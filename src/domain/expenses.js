import { addDays, formatDate } from '../core/dates.js';
import { conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { formatMoney } from '../core/money.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

export const CATEGORIES = {
  travel: 'Travel', meals: 'Meals', accommodation: 'Accommodation', office: 'Office supplies', phone: 'Phone and internet', training: 'Training', other: 'Other',
};

export function createExpenses({ db, clock, settings, policy, people, documents, notifications, audit, approvals }) {
  const SELECT = `
    SELECT x.*, e.first_name || ' ' || e.last_name AS person, d.first_name || ' ' || d.last_name AS decided_by_name
    FROM expenses x JOIN employees e ON e.id = x.employee_id LEFT JOIN employees d ON d.id = x.decided_by`;
  const money = (amount) => formatMoney(amount, settings.get('currency'));
  const summary = (row) => `${money(row.amount)} for ${row.description} (${CATEGORIES[row.category] ?? row.category}, ${formatDate(row.spent_on)})`;
  const present = ({ channel, decided_by, ...row }) => ({
    ...row, ref: `E${row.id}`, category_name: CATEGORIES[row.category] ?? row.category, receipts: documents.listFor('expense_id', row.id),
  });
  const forActor = (actor) => (row) => ({ ...present(row), may_mark_paid: row.status === 'approved' && isStaff(actor) && policy.canDecide(actor, row.employee_id) });
  const get = (actor, id) => {
    const row = db.get(`${SELECT} WHERE x.id = ?`, id);
    if (!row || policy.level(actor, row.employee_id) === 'none') throw notFound('This expense');
    return row;
  };

  const service = {
    summary,
    create(actor, input) {
      const row = parse({ spent_on: v.date(), category: v.oneOf(Object.keys(CATEGORIES)), description: v.text(200), amount: v.int(1, 1_000_000_000_000) }, input);
      const today = policy.today();
      const person = people.find(actor.employeeId);
      if (row.spent_on > today) throw invalidField('spent_on', 'The date must not be in the future.');
      if (row.spent_on < person.hire_date) throw invalidField('spent_on', 'The date is before your first day.');
      if (row.spent_on < addDays(today, -366)) throw invalidField('spent_on', 'Expenses older than a year cannot be entered.');
      return db.tx(() => {
        const id = db.insert('expenses', { ...row, employee_id: actor.employeeId, status: 'pending', channel: actor.channel, created_at: clock.now() });
        audit(actor, 'request', 'expense', id, { employeeId: actor.employeeId, changes: { amount: [null, row.amount], description: [null, row.description] } });
        notifications.send(policy.askedPeople(actor.employeeId), {
          kind: 'request', link: '/', exceptId: actor.employeeId, text: text('notice.expense.request', { person: actor.name, ref: `E${id}`, expense: summary(row) }),
          hint: text('notice.decide_hint', { ref: `E${id}` }),
        });
        return id;
      });
    },
    addReceipt(actor, id, file) {
      return db.tx(() => {
        const row = get(actor, id);
        if (row.employee_id !== actor.employeeId) throw forbidden('Only the person who submitted the expense can add receipts.');
        if (row.status !== 'pending') throw conflict('Receipts can only be added before the decision.');
        if (documents.listFor('expense_id', id).length >= 5) throw conflict('At most five receipts per expense.');
        return documents.store(actor, 'expense_id', id, file);
      });
    },
    read: (actor, id) => forActor(actor)(get(actor, id)),
    mine: (actor) => db.all(`${SELECT} WHERE x.employee_id = ? ORDER BY x.id DESC LIMIT 200`, actor.employeeId).map(forActor(actor)),
    /** For HR: everything, or only one status. */
    all(actor, status) {
      policy.requireStaff(actor);
      return db.all(`${SELECT} WHERE (? IS NULL OR x.status = ?) ORDER BY x.id DESC LIMIT 500`, status || null, status || null).map(forActor(actor));
    },
    cancel(actor, id) {
      db.tx(() => {
        const { changes } = db.run("UPDATE expenses SET status = 'cancelled' WHERE id = ? AND employee_id = ? AND status = 'pending'", id, actor.employeeId);
        if (!changes) throw notFound('This open expense');
        audit(actor, 'cancel', 'expense', id, { employeeId: actor.employeeId, changes: { status: ['pending', 'cancelled'] } });
      });
    },
    decide(actor, id, input) {
      const { approve, note } = parse({ approve: v.bool(), note: v.text(500, { optional: true, lines: true }) }, input);
      return db.tx(() => {
        const row = get(actor, id);
        if (!policy.canDecide(actor, row.employee_id)) throw forbidden('You cannot decide on your own expense.');
        if (row.status !== 'pending') throw conflict(`This expense has already been ${row.status}.`, 'decided');
        if (!approve && !note) throw invalidField('note', 'Please give a reason.');
        const status = approve ? 'approved' : 'rejected';
        db.update('expenses', id, { status, decided_by: actor.employeeId, decided_at: clock.now(), decision_note: note });
        const own = row.employee_id === actor.employeeId;
        audit(actor, own ? 'self-approved' : approve ? 'approve' : 'reject', 'expense', id, { employeeId: row.employee_id, changes: { status: ['pending', status], amount: [row.amount, row.amount] } });
        notifications.send([row.employee_id], {
          kind: 'decision', link: '/expenses', exceptId: own ? actor.employeeId : null,
          text: text(`notice.expense.${status}`, { expense: summary(row), by: actor.name, note: note ? ` Note: ${note}` : '' }),
        });
        return { person: row.person, type: 'Expense', period: summary(row), status };
      });
    },
    markPaid(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = get(actor, id);
        if (!policy.canDecide(actor, row.employee_id)) throw forbidden('Somebody else has to mark your own expense as paid.');
        const { changes } = db.run("UPDATE expenses SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'approved'", clock.now(), id);
        if (!changes) throw conflict('Only approved expenses can be marked as paid.');
        audit(actor, 'paid', 'expense', id, { employeeId: row.employee_id, changes: { status: ['approved', 'paid'] } });
        notifications.send([row.employee_id], { kind: 'expense', link: '/expenses', exceptId: actor.employeeId, text: text('notice.expense.paid', { expense: summary(row) }) });
      });
    },
    pending(actor) {
      const team = policy.decidesFor(actor);
      return db.all(`${SELECT} WHERE x.status = 'pending' ORDER BY x.id`)
        .filter((row) => (team === null || team.includes(row.employee_id)) && policy.canDecide(actor, row.employee_id))
        .map((row) => ({
          id: row.id, kind: 'expense', employee_id: row.employee_id, person: row.person, title: 'Expense', detail: summary(row), note: null, created_at: row.created_at,
          receipts: documents.listFor('expense_id', row.id).map(({ id, name }) => ({ id, name })),
        }));
    },
  };
  approvals.register('E', { pending: service.pending, decide: service.decide });
  return service;
}
