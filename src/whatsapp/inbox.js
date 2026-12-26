import { AppError } from '../core/errors.js';
import { hmacSha256 } from '../core/crypto.js';
import { sameSignature } from './graph-api.js';
import { text } from './texts/index.js';

export const LATE_MS = 15 * 60_000;
const string = (value, max = 200) => (typeof value === 'string' && value.length && value.length <= max ? value : null);

/** Reads the parts that are used from a webhook body; everything else is ignored. */
export function readPayload(payload, phoneNumberId) {
  const messages = [];
  const reports = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      if (change?.field !== 'messages' || !value || String(value.metadata?.phone_number_id ?? '') !== phoneNumberId) continue;
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const id = string(message?.id);
        const phone = /^\d{5,20}$/.test(message?.from ?? '') ? message.from : null;
        const only = contacts.length === 1 ? contacts[0] : null;
        const userId = string(message?.from_user_id) ?? string(only?.user_id);
        const seconds = Number(message?.timestamp);
        if (!id || (!phone && !userId) || !Number.isFinite(seconds)) continue;
        messages.push({ id, phone, wa_user_id: userId, sent_at: seconds * 1000, ...content(message) });
      }
      for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
        const id = string(status?.id);
        if (id) reports.push({ id, status: String(status.status), error: status.errors?.[0]?.code ? `WhatsApp could not deliver the message (error ${Number(status.errors[0].code)}).` : null });
      }
    }
  }
  return { messages, reports };
}

function content(message) {
  const none = { type: 'other', body: null, media_id: null, media_type: null };
  switch (message.type) {
    case 'text': return { ...none, type: 'text', body: string(message.text?.body, 5000) };
    case 'button': return { ...none, type: 'text', body: string(message.button?.text, 5000) };
    case 'interactive': return { ...none, type: 'text', body: string(message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title, 5000) };
    case 'image':
    case 'document': {
      const file = message[message.type];
      return { type: 'file', body: string(file?.caption, 5000), media_id: string(file?.id, 40), media_type: string(file?.mime_type) };
    }
    // Reactions and system events need no answer.
    case 'reaction': case 'system': case 'unsupported': return { ...none, type: 'silent' };
    default: return none;
  }
}

/**
 * Received messages are stored first and answered afterwards. The booking, the reply and
 * the mark "done" are one transaction: a repeated delivery or a crash books nothing twice.
 */
export function createInbox({ db, clock, settings, secrets, links, outbox, conversation, log }) {
  const busy = new Set();
  const work = new Set();

  /** Runs outside of requests; `prepare` may wait for a file or for Claude. */
  async function handle(id) {
    const row = db.get("SELECT * FROM wa_inbound WHERE id = ? AND status = 'received'", id);
    if (!row) return;
    const finish = (status = 'done') => db.run('UPDATE wa_inbound SET status = ? WHERE id = ?', status, id);
    const answer = (body, status) => db.tx(() => {
      if (body) outbox.reply(row.employee_id, row.channel, body);
      finish(status);
    });
    const actor = links.actorFor(row.employee_id, row.channel);
    if (!actor) {
      links.drop(row.employee_id, row.channel);
      finish('ignored');
      return;
    }
    try {
      if (row.type === 'silent') return finish();
      if (clock.now() - row.sent_at > LATE_MS) return answer(text('late'));
      const prepared = await conversation.prepare(actor, row);
      db.tx(() => {
        if (db.value('SELECT status FROM wa_inbound WHERE id = ?', id) !== 'received') return;
        // The account may have been locked while a file or Claude was awaited.
        if (!links.actorFor(row.employee_id, row.channel)) return finish('ignored');
        const reply = conversation.answer(actor, row, prepared);
        if (reply) outbox.reply(row.employee_id, row.channel, reply);
        finish();
      });
    } catch (error) {
      if (error instanceof AppError) return answer(conversation.explain(error, actor));
      log('error', 'message_failed', { message: id, error: String(error.stack ?? error) });
      answer(text('error'), 'failed');
    }
  }

  async function person(key, employeeId, channel) {
    try {
      for (;;) {
        const id = db.value("SELECT min(id) FROM wa_inbound WHERE status = 'received' AND employee_id = ? AND channel = ?", employeeId, channel);
        if (!id) break;
        await handle(id);
      }
    } catch (error) {
      log('error', 'inbox_failed', { error: String(error.stack ?? error) });
    } finally {
      busy.delete(key);
    }
  }

  const service = {
    /** One worker per person keeps the order; people do not wait for each other. */
    kick() {
      for (const { employee_id: employeeId, channel } of db.all("SELECT DISTINCT employee_id, channel FROM wa_inbound WHERE status = 'received' AND employee_id IS NOT NULL")) {
        const key = `${employeeId}:${channel}`;
        if (busy.has(key)) continue;
        busy.add(key);
        const promise = person(key, employeeId, channel).finally(() => work.delete(promise));
        work.add(promise);
      }
    },
    idle: async () => {
      while (work.size) await Promise.all(work);
    },

    /** Stores one message. Returns false when it is already known. Must run inside a transaction. */
    store({ id, channel, wa_user_id: userId = null, phone = null, type, body, media_id: mediaId = null, media_type: mediaType = null, sent_at: sentAt }, employeeId) {
      const linkCode = channel === 'whatsapp' && type === 'text' ? /^\s*link[\s:]+(\S.{0,40})$/i.exec(body ?? '') : null;
      const row = {
        wa_message_id: id, channel, wa_user_id: userId, phone, employee_id: employeeId, type, body, media_id: mediaId, media_type: mediaType,
        sent_at: sentAt, received_at: clock.now(), status: 'received',
      };
      if (linkCode) Object.assign(row, { body: null, status: 'done' }); // codes are not kept
      // Nothing is kept about unknown senders except that the message was seen.
      if (!employeeId && !linkCode) Object.assign(row, { body: null, media_id: null, media_type: null, wa_user_id: null, phone: null, status: 'ignored' });
      const { changes, id: stored } = db.run(
        `INSERT OR IGNORE INTO wa_inbound (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, ...Object.values(row),
      );
      if (!changes) return false;
      if (linkCode) {
        const linked = redeem({ wa_user_id: userId, phone }, linkCode[1], employeeId, sentAt);
        db.update('wa_inbound', stored, linked ? { employee_id: linked } : { status: 'ignored', ...(employeeId ? {} : { wa_user_id: null, phone: null }) });
      } else if (employeeId) {
        db.run('UPDATE wa_links SET last_inbound_at = max(coalesce(last_inbound_at, 0), ?) WHERE employee_id = ? AND channel = ?', Math.min(sentAt, clock.now()), employeeId, channel);
      }
      return true;
    },

    // --- Webhook --------------------------------------------------------------------------------
    /** The answer to Meta's verification request, or null. */
    verify(query) {
      const token = secrets.get('wa_verify_token');
      const matches = token && query['hub.mode'] === 'subscribe' && sameSignature(token, `sha256=${query['hub.verify_token'] ?? ''}`);
      return matches && /^[\w-]{1,200}$/.test(query['hub.challenge'] ?? '') ? query['hub.challenge'] : null;
    },
    /** Checks the signature over the raw bytes and stores everything before Meta gets its answer. */
    receive(bytes, signature) {
      const secret = secrets.get('wa_app_secret');
      if (!settings.get('wa_enabled') || !secret || !sameSignature(hmacSha256(secret, bytes), signature)) throw new AppError(401, 'signature', 'The signature is not valid.');
      let payload;
      try {
        payload = JSON.parse(bytes.toString('utf8'));
      } catch {
        throw new AppError(400, 'invalid', 'The request contains no valid JSON.');
      }
      const { messages, reports } = readPayload(payload, settings.get('wa_phone_number_id'));
      db.tx(() => {
        settings.set({ wa_last_webhook_at: clock.now() });
        for (const message of messages) service.store({ ...message, channel: 'whatsapp' }, links.identify(message));
        for (const report of reports) outbox.report(report);
      });
      service.kick();
    },
  };

  function redeem(sender, code, employeeId, sentAt) {
    if (clock.now() - sentAt > LATE_MS) return null;
    try {
      const linked = links.redeem(sender, code);
      if (linked) outbox.reply(linked, 'whatsapp', text('link.done', { name: links.actorFor(linked, 'whatsapp').name, company: settings.get('company_name') }));
      else if (employeeId) outbox.reply(employeeId, 'whatsapp', text('link.wrong'));
      return linked;
    } catch (error) {
      // Only somebody who is already linked learns why it did not work.
      if (error instanceof AppError && employeeId) outbox.reply(employeeId, 'whatsapp', error.message);
      return null;
    }
  }
  return service;
}
