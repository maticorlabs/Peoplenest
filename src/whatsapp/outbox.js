const SECOND = 1000;
/** Pauses after the first, second ... failed attempt. After the last one the message counts as failed. */
export const PAUSES = [5 * SECOND, 30 * SECOND, 120 * SECOND, 600 * SECOND, 3600 * SECOND];
const WINDOW = 24 * 3600 * SECOND;
const LONGEST = 4096;
const RANK = { sent: 1, delivered: 2, read: 3 };

/** Queue of outgoing messages. Entries are written in the transaction of the event they report. */
export function createOutbox({ db, clock, settings, policy, hooks, graph, log }) {
  let running = null;
  let again = false;

  function add(employeeId, channel, kind, body) {
    const link = db.get('SELECT * FROM wa_links WHERE employee_id = ? AND channel = ?', employeeId, channel);
    if (!link) return null;
    const now = clock.now();
    const id = db.insert('wa_outbox', {
      employee_id: employeeId, channel, wa_user_id: link.wa_user_id, phone: link.phone, kind,
      body: body.length > LONGEST ? `${body.slice(0, LONGEST - 4)} ...` : body,
      status: channel === 'simulator' ? 'delivered' : 'queued', next_at: now, created_at: now, updated_at: now,
    });
    if (channel === 'whatsapp') db.afterCommit(() => service.kick());
    return id;
  }
  const mark = (id, values) => db.update('wa_outbox', id, { ...values, updated_at: clock.now() });

  /** The oldest waiting message of each person, so that the order is kept. */
  const due = () => db.all(
    `SELECT o.* FROM wa_outbox o WHERE o.status = 'queued' AND o.channel = 'whatsapp' AND o.next_at <= ?
       AND NOT EXISTS (SELECT 1 FROM wa_outbox p WHERE p.employee_id = o.employee_id AND p.channel = o.channel AND p.status = 'queued' AND p.id < o.id)
     ORDER BY o.id LIMIT 20`, clock.now(),
  );

  async function deliver(row) {
    const link = db.get("SELECT wa_user_id, phone, last_inbound_at FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", row.employee_id);
    if (!link || !policy.withAccess([row.employee_id]).length) return mark(row.id, { status: 'skipped', error: 'The phone is not linked any more.' });
    let template = null;
    if (clock.now() - (link.last_inbound_at ?? 0) >= WINDOW - 60 * SECOND) {
      const name = settings.get('wa_template_name');
      if (!name) return mark(row.id, { status: 'skipped', error: 'Outside the 24-hour window and no template is configured.' });
      template = { name, language: settings.get('wa_template_language') };
    }
    try {
      // Always to the phone that is linked now, not to the one of the moment of writing.
      const id = await graph.send({ ...row, wa_user_id: link.wa_user_id, phone: link.phone }, row.body, { template });
      // Payslip links are secrets: they stay only as long as they are needed for sending.
      return mark(row.id, { status: 'sent', wa_message_id: id, attempts: row.attempts + 1, error: null, body: row.body.replace(/\/p\/[\w-]+/g, '/p/...') });
    } catch (error) {
      if (!('temporary' in error)) throw error;
      const pause = PAUSES[row.attempts];
      if (error.temporary && pause !== undefined) return mark(row.id, { attempts: row.attempts + 1, next_at: clock.now() + pause, error: error.message });
      log('warn', 'whatsapp_send_failed', { message: row.id, code: error.code });
      return mark(row.id, { status: 'failed', attempts: row.attempts + 1, error: error.message });
    }
  }
  async function work() {
    do {
      again = false;
      for (let rows = due(); graph.ready() && rows.length; rows = due()) await Promise.all(rows.map(deliver));
    } while (again);
  }

  const service = {
    reply: (employeeId, channel, body) => add(employeeId, channel, 'reply', body),
    notice(employeeId, { text: body, hint }) {
      const content = hint ? `${body}\n\n${hint}` : body;
      add(employeeId, 'simulator', 'notice', content);
      if (settings.get('wa_enabled') && settings.get('wa_notices')) add(employeeId, 'whatsapp', 'notice', content);
    },
    /** Starts sending unless it already runs. */
    kick() {
      if (running) {
        again = true;
        return running;
      }
      running = work().catch((error) => log('error', 'outbox_failed', { error: String(error.stack ?? error) })).finally(() => { running = null; });
      return running;
    },
    idle: async () => {
      while (running) await running;
    },
    /** Delivery reports. Late reports never set a message back. */
    report({ id, status, error }) {
      const row = db.get("SELECT id, status FROM wa_outbox WHERE wa_message_id = ? AND channel = 'whatsapp'", id);
      if (!row) return;
      if (status === 'failed') {
        if (row.status !== 'read' && row.status !== 'delivered') mark(row.id, { status: 'failed', error: error ?? 'WhatsApp could not deliver the message.' });
      } else if (RANK[status] > (RANK[row.status] ?? 0)) mark(row.id, { status });
    },
    failed: () => db.all(
      `SELECT o.id, o.kind, o.status, o.error, o.attempts, o.created_at, o.body IS NOT NULL AS can_retry, e.first_name || ' ' || e.last_name AS person FROM wa_outbox o JOIN employees e ON e.id = o.employee_id
       WHERE o.channel = 'whatsapp' AND o.status IN ('failed','skipped') ORDER BY o.id DESC LIMIT 50`,
    ),
    counts: () => Object.fromEntries(db.all("SELECT status, count(*) AS n FROM wa_outbox WHERE channel = 'whatsapp' GROUP BY status").map((row) => [row.status, row.n])),
    retry(id) {
      const changed = db.run("UPDATE wa_outbox SET status = 'queued', attempts = 0, next_at = ?, updated_at = ? WHERE id = ? AND channel = 'whatsapp' AND status IN ('failed','skipped') AND body IS NOT NULL", clock.now(), clock.now(), id).changes;
      if (changed) db.afterCommit(() => service.kick());
      return changed > 0;
    },
  };
  hooks.noticed.push((employeeId, notice) => service.notice(employeeId, notice));
  return service;
}
