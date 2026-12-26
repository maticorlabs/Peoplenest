import { conflict, invalidField, notFound } from '../core/errors.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

export function createAnnouncements({ db, clock, policy, people, notifications, audit }) {
  const departmentOf = (employeeId) => db.value('SELECT department_id FROM employees WHERE id = ?', employeeId);
  const audience = (departmentId) => people.all().filter((row) => row.state === 'active' && (!departmentId || row.department_id === departmentId)).map((row) => row.id);
  const SELECT = `
    SELECT a.*, d.name AS department, e.first_name || ' ' || e.last_name AS author,
           EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.employee_id = ?) AS seen
    FROM announcements a LEFT JOIN departments d ON d.id = a.department_id LEFT JOIN employees e ON e.id = a.author_id`;
  const present = ({ author_id, seen, ...row }) => ({ ...row, seen: Boolean(seen) });
  const concerns = (actor, row) => row.department_id === null || row.department_id === departmentOf(actor.employeeId);

  const service = {
    /** What concerns the person; HR may ask for everything. */
    list(actor, { all = false, limit = 50 } = {}) {
      if (all) policy.requireStaff(actor);
      const rows = db.all(`${SELECT} ORDER BY a.id DESC`, actor.employeeId).filter((row) => all || concerns(actor, row)).slice(0, limit).map(present);
      if (!all) return rows;
      return rows.map((row) => ({
        ...row, audience: audience(row.department_id).length, readers: db.value('SELECT count(*) FROM announcement_reads WHERE announcement_id = ?', row.id),
      }));
    },
    publish(actor, input) {
      policy.requireStaff(actor);
      const { whatsapp, ...row } = parse({
        title: v.text(120), body: v.text(3000, { lines: true }), department_id: v.id({ optional: true }), whatsapp: v.bool({ fallback: false }),
      }, input);
      return db.tx(() => {
        if (row.department_id && !db.value('SELECT 1 FROM departments WHERE id = ?', row.department_id)) throw invalidField('department_id', 'This department does not exist.');
        const id = db.insert('announcements', { ...row, author_id: actor.employeeId, published_at: clock.now() });
        audit(actor, 'publish', 'announcement', id, { changes: { title: [null, row.title], whatsapp: [null, whatsapp] } });
        const recipients = audience(row.department_id);
        notifications.send(recipients, { kind: 'news', link: '/news', exceptId: actor.employeeId, whatsapp: false, text: text('notice.news', { title: row.title }) });
        if (whatsapp) notifications.message(recipients, text('notice.news_message', { title: row.title, body: row.body }), actor.employeeId);
        return id;
      });
    },
    markSeen(actor, id) {
      const row = db.get('SELECT department_id FROM announcements WHERE id = ?', id);
      if (!row || !concerns(actor, row)) throw notFound('This announcement');
      db.run('INSERT OR IGNORE INTO announcement_reads (announcement_id, employee_id) VALUES (?, ?)', id, actor.employeeId);
    },
    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT title FROM announcements WHERE id = ?', id);
        if (!row) throw notFound('This announcement');
        db.run('DELETE FROM announcements WHERE id = ?', id);
        audit(actor, 'delete', 'announcement', id, { changes: { title: [row.title, null] } });
      });
    },
  };
  return service;
}

/** Questions to HR. Only the person who asked and HR can read them. */
export function createTickets({ db, clock, policy, notifications, audit }) {
  const MESSAGE = v.text(3000, { lines: true });
  const SELECT = `SELECT t.*, e.first_name || ' ' || e.last_name AS person FROM tickets t JOIN employees e ON e.id = t.employee_id`;
  const get = (actor, id) => {
    const row = db.get(`${SELECT} WHERE t.id = ?`, id);
    if (!row || (row.employee_id !== actor.employeeId && !isStaff(actor))) throw notFound('This question');
    return row;
  };
  const short = (body) => (body.length > 700 ? `${body.slice(0, 700)}...` : body);

  const service = {
    mine: (actor) => db.all(`${SELECT} WHERE t.employee_id = ? ORDER BY t.updated_at DESC, t.id DESC LIMIT 200`, actor.employeeId),
    /** For HR: everything, open questions first. */
    all(actor, status) {
      policy.requireStaff(actor);
      return db.all(
        `${SELECT} WHERE (? IS NULL OR t.status = ?) ORDER BY t.status = 'open' DESC, t.updated_at DESC, t.id DESC LIMIT 500`, status || null, status || null,
      );
    },
    read(actor, id) {
      const row = get(actor, id);
      return {
        ...row,
        messages: db.all(
          `SELECT m.id, m.from_hr, m.body, m.created_at, e.first_name || ' ' || e.last_name AS author FROM ticket_messages m
           LEFT JOIN employees e ON e.id = m.author_id WHERE m.ticket_id = ? ORDER BY m.id`, id,
        ).map((message) => ({ ...message, from_hr: Boolean(message.from_hr) })),
      };
    },
    ask(actor, input) {
      const { subject, body } = parse({ subject: v.text(120), body: MESSAGE }, input);
      return db.tx(() => {
        const now = clock.now();
        const id = db.insert('tickets', { employee_id: actor.employeeId, subject, status: 'open', created_at: now, updated_at: now });
        db.insert('ticket_messages', { ticket_id: id, author_id: actor.employeeId, from_hr: 0, body, created_at: now });
        audit(actor, 'create', 'question', id, { employeeId: actor.employeeId });
        notifications.send(policy.staffIds(), { kind: 'question', link: `/questions/${id}`, exceptId: actor.employeeId, text: text('notice.question', { person: actor.name, subject, id }) });
        return id;
      });
    },
    reply(actor, id, input) {
      const { body, close } = parse({ body: MESSAGE, close: v.bool({ fallback: false }) }, input);
      return db.tx(() => {
        const row = get(actor, id);
        if (db.value('SELECT count(*) FROM ticket_messages WHERE ticket_id = ?', id) >= 200) throw conflict('This conversation is very long. Please ask a new question.');
        const fromHr = row.employee_id !== actor.employeeId;
        const now = clock.now();
        const message = db.insert('ticket_messages', { ticket_id: id, author_id: actor.employeeId, from_hr: fromHr, body, created_at: now });
        db.update('tickets', id, { status: fromHr ? (close ? 'closed' : 'answered') : 'open', updated_at: now });
        audit(actor, 'reply', 'question', id, { employeeId: row.employee_id });
        const target = { kind: 'question', link: `/questions/${id}`, exceptId: actor.employeeId };
        if (fromHr) {
          notifications.send([row.employee_id], { ...target, text: text('notice.answer', { subject: row.subject, body: short(body), id }), hint: text('notice.answer_hint', { id }) });
        } else {
          notifications.send(policy.staffIds(), { ...target, text: text('notice.question', { person: actor.name, subject: row.subject, id }) });
        }
        return message;
      });
    },
    close(actor, id) {
      db.tx(() => {
        const row = get(actor, id);
        if (row.status === 'closed') return;
        db.update('tickets', id, { status: 'closed', updated_at: clock.now() });
        audit(actor, 'close', 'question', id, { employeeId: row.employee_id });
      });
    },
  };
  return service;
}
