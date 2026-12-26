import { randomCode, sha256 } from '../core/crypto.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { text } from './texts/index.js';

export const CODE_MS = 10 * 60_000;
export const WRONG_CODES = 5;
const HOUR = 3_600_000;
const clean = (code) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Which WhatsApp account belongs to which person. Meta's user id is the proof;
 * the phone number may be missing and can be given to somebody else.
 */
export function createLinks({ db, clock, settings, policy, accounts, notifications, audit, hooks }) {
  const drop = (employeeId, channel = 'whatsapp') => {
    db.run('DELETE FROM wa_links WHERE employee_id = ? AND channel = ?', employeeId, channel);
    db.run('DELETE FROM wa_dialogs WHERE employee_id = ? AND channel = ?', employeeId, channel);
    // Nothing that was meant for this phone can be sent to the next one, or again to this one.
    db.run("UPDATE wa_outbox SET status = CASE status WHEN 'queued' THEN 'skipped' ELSE status END, body = NULL, updated_at = ? WHERE employee_id = ? AND channel = ? AND status IN ('queued','failed','skipped')", clock.now(), employeeId, channel);
  };
  const senderKey = ({ wa_user_id: userId, phone }) => sha256(userId ? `u:${userId}` : `p:${phone}`);

  const service = {
    drop,
    /** Finds the person of a sender. A number that now belongs to another WhatsApp account loses its link. */
    identify(sender) {
      const { wa_user_id: userId, phone } = sender;
      let link = userId ? db.get("SELECT * FROM wa_links WHERE channel = 'whatsapp' AND wa_user_id = ?", userId) : null;
      const byPhone = phone ? db.get("SELECT * FROM wa_links WHERE channel = 'whatsapp' AND phone = ?", phone) : null;
      if (byPhone && byPhone.employee_id !== link?.employee_id) {
        if (link || (userId && byPhone.wa_user_id && byPhone.wa_user_id !== userId)) {
          drop(byPhone.employee_id);
          audit(null, 'unlink', 'whatsapp', null, { employeeId: byPhone.employee_id, changes: { reason: [null, 'number has a new owner'] } });
          notifications.send([byPhone.employee_id], { kind: 'whatsapp', link: '/profile', whatsapp: false, text: text('notice.unlinked') });
        } else link = byPhone;
      }
      if (!link) return null;
      if ((userId && !link.wa_user_id) || (phone && link.phone !== phone)) {
        db.run("UPDATE wa_links SET wa_user_id = coalesce(?, wa_user_id), phone = coalesce(?, phone) WHERE employee_id = ? AND channel = 'whatsapp'", userId, phone, link.employee_id);
      }
      return link.employee_id;
    },

    /** The actor behind a link, or null when the account is locked or the employment has ended. */
    actorFor(employeeId, channel) {
      if (!policy.withAccess([employeeId]).length) return null;
      const actor = accounts.actorOf(accounts.userOf(employeeId), channel);
      return channel === 'simulator' && policy.isDemo(employeeId) ? { ...actor, demoOnly: true } : actor;
    },

    ignored: (sender) => db.value('SELECT count(*) FROM wa_code_attempts WHERE sender = ? AND at > ?', senderKey(sender), clock.now() - HOUR) >= WRONG_CODES,

    /** Returns the linked employee or null. Wrong codes are counted per sender. */
    redeem(sender, given) {
      if (service.ignored(sender)) return null;
      const code = clean(given);
      const row = db.get('SELECT employee_id FROM wa_link_codes WHERE code_hash = ? AND expires_at > ?', sha256(code), clock.now());
      const actor = row ? service.actorFor(row.employee_id, 'whatsapp') : null;
      if (!actor) {
        db.insert('wa_code_attempts', { sender: senderKey(sender), at: clock.now() });
        return null;
      }
      const owner = service.identify(sender);
      if (owner && owner !== row.employee_id) throw conflict(text('link.other_person'), 'linked');
      db.run('DELETE FROM wa_link_codes WHERE employee_id = ?', row.employee_id);
      drop(row.employee_id);
      db.insert('wa_links', {
        employee_id: row.employee_id, channel: 'whatsapp', wa_user_id: sender.wa_user_id, phone: sender.phone, linked_at: clock.now(), last_inbound_at: clock.now(),
      });
      audit(actor, 'link', 'whatsapp', null, { employeeId: row.employee_id });
      notifications.send([row.employee_id], { kind: 'whatsapp', link: '/profile', whatsapp: false, text: text('notice.linked', { end: sender.phone ? ` ending in ${sender.phone.slice(-4)}` : '' }) });
      return row.employee_id;
    },

    // --- Own profile in the web application ---------------------------------------------------
    state(actor) {
      const link = db.get("SELECT phone, linked_at, last_inbound_at FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", actor.employeeId);
      return {
        enabled: settings.get('wa_enabled'), number: settings.get('wa_number'),
        link: link ? { phone_end: link.phone?.slice(-4) ?? null, linked_at: link.linked_at, last_message_at: link.last_inbound_at } : null,
      };
    },
    createCode(actor) {
      if (!settings.get('wa_enabled')) throw conflict('WhatsApp is not switched on for this company.');
      if (actor.channel !== 'web') throw new AppError(403, 'forbidden', 'A code can only be created in the web application.');
      const code = randomCode(8);
      const expires = clock.now() + CODE_MS;
      db.run(
        'INSERT INTO wa_link_codes (employee_id, code_hash, expires_at) VALUES (?, ?, ?) ON CONFLICT (employee_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at',
        actor.employeeId, sha256(code), expires,
      );
      return { command: `link ${code.slice(0, 4)}-${code.slice(4)}`, expires_at: expires, number: settings.get('wa_number') };
    },
    unlinkOwn(actor) {
      db.tx(() => {
        db.run('DELETE FROM wa_link_codes WHERE employee_id = ?', actor.employeeId);
        if (!db.value("SELECT 1 FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", actor.employeeId)) return;
        drop(actor.employeeId);
        audit(actor, 'unlink', 'whatsapp', null, { employeeId: actor.employeeId });
      });
    },
    /** For lost phones: HR ends the link of somebody else. */
    unlink(actor, employeeId) {
      policy.requireStaff(actor);
      db.tx(() => {
        if (!db.value("SELECT 1 FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", employeeId)) throw notFound('A linked phone');
        drop(employeeId);
        audit(actor, 'unlink', 'whatsapp', null, { employeeId });
        notifications.send([employeeId], { kind: 'whatsapp', link: '/profile', text: text('notice.unlinked_by', { by: actor.name }) });
      });
    },
  };
  // A new password by link ends every access, also that of a phone that a stranger may have linked.
  hooks.accessReset.push((actor) => service.unlinkOwn(actor));
  return service;
}
