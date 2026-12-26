import { changesBetween } from '../core/audit.js';
import { formatDate } from '../core/dates.js';
import { conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

const GOAL = {
  title: v.text(160), description: v.text(2000, { optional: true, lines: true }), due_date: v.date({ optional: true }),
  progress: v.int(0, 100, { fallback: 0 }), status: v.oneOf(['open', 'done', 'dropped'], { fallback: 'open' }),
};

/** Goals and review cycles. */
export function createDevelopment({ db, clock, policy, people, notifications, audit }) {
  const visible = (actor, employeeId) => policy.requireLevel(actor, employeeId, 'full', 'team', 'self');

  const goals = {
    list(actor, employeeId) {
      visible(actor, employeeId);
      return db.all("SELECT * FROM goals WHERE employee_id = ? ORDER BY status = 'open' DESC, due_date IS NULL, due_date, id DESC", employeeId);
    },
    create(actor, employeeId, input) {
      visible(actor, employeeId);
      const row = parse(GOAL, input);
      return db.tx(() => {
        const now = clock.now();
        const id = db.insert('goals', { ...row, employee_id: employeeId, created_at: now, updated_at: now });
        audit(actor, 'create', 'goal', id, { employeeId, changes: changesBetween(null, { title: row.title, due_date: row.due_date }) });
        notifications.send([employeeId], { kind: 'goal', link: '/development', exceptId: actor.employeeId, text: text('notice.goal', { title: row.title }) });
        return id;
      });
    },
    change(actor, id, input) {
      const values = parse(GOAL, input, { partial: true });
      db.tx(() => {
        const row = db.get('SELECT * FROM goals WHERE id = ?', id);
        if (!row || policy.level(actor, row.employee_id) === 'none') throw notFound('This goal');
        if (values.status === 'done') values.progress = 100;
        const changes = changesBetween(row, values);
        if (!Object.keys(changes).length) return;
        db.update('goals', id, { ...values, updated_at: clock.now() });
        audit(actor, 'change', 'goal', id, { employeeId: row.employee_id, changes });
      });
    },
  };

  const SELECT = `
    SELECT r.*, c.name AS cycle, c.due_date, e.first_name || ' ' || e.last_name AS person, m.first_name || ' ' || m.last_name AS reviewer
    FROM reviews r JOIN review_cycles c ON c.id = r.cycle_id JOIN employees e ON e.id = r.employee_id LEFT JOIN employees m ON m.id = r.reviewer_id`;
  /** Each side sees the other's text only after it was handed over, also when the person works in HR. */
  function present(actor, row) {
    const own = row.employee_id === actor.employeeId;
    const { reviewer_id, ...shown } = row;
    if (own && !row.shared_at) Object.assign(shown, { manager_text: null, rating: null, reviewer: null });
    if (!own && !row.self_done_at) shown.self_text = null;
    return {
      ...shown, own, can_assess: !own && !row.shared_at && policy.canDecide(actor, row.employee_id),
      state: row.acknowledged_at ? 'finished' : row.shared_at ? 'shared' : row.self_done_at ? 'assess' : 'self',
    };
  }
  const get = (actor, id) => {
    const row = db.get(`${SELECT} WHERE r.id = ?`, id);
    if (!row || policy.level(actor, row.employee_id) === 'none') throw notFound('This review');
    return row;
  };

  const reviews = {
    cycles(actor) {
      policy.requireStaff(actor);
      return db.all(
        `SELECT c.*, count(r.id) AS people, count(r.self_done_at) AS self_done, count(r.shared_at) AS shared, count(r.acknowledged_at) AS finished
         FROM review_cycles c LEFT JOIN reviews r ON r.cycle_id = c.id GROUP BY c.id ORDER BY c.id DESC`,
      );
    },
    start(actor, input) {
      policy.requireStaff(actor);
      const { department_id: department, ...row } = parse({ name: v.text(80), due_date: v.date(), department_id: v.id({ optional: true }) }, input);
      if (row.due_date < policy.today()) throw invalidField('due_date', 'The date must not be in the past.');
      return db.tx(() => {
        if (db.all('SELECT name FROM review_cycles').some((cycle) => cycle.name.toLowerCase() === row.name.toLowerCase())) throw invalidField('name', 'This name is already used.');
        const members = people.all().filter((person) => person.state === 'active' && (!department || person.department_id === department)).map((person) => person.id);
        if (!members.length) throw invalidField('department_id', 'Nobody works in this department at present.');
        const id = db.insert('review_cycles', { ...row, created_at: clock.now() });
        for (const employeeId of members) db.insert('reviews', { cycle_id: id, employee_id: employeeId });
        audit(actor, 'create', 'review_cycle', id, { changes: { name: [null, row.name], people: [null, members.length] } });
        notifications.send(members, { kind: 'review', link: '/development', text: text('notice.review_start', { cycle: row.name, date: formatDate(row.due_date) }) });
        return id;
      });
    },
    removeCycle(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT name FROM review_cycles WHERE id = ?', id);
        if (!row) throw notFound('This review cycle');
        if (db.value('SELECT 1 FROM reviews WHERE cycle_id = ? AND (self_text IS NOT NULL OR manager_text IS NOT NULL) LIMIT 1', id)) {
          throw conflict('Somebody has already written something, so this review cycle cannot be deleted.');
        }
        db.run('DELETE FROM review_cycles WHERE id = ?', id);
        audit(actor, 'delete', 'review_cycle', id, { changes: { name: [row.name, null] } });
      });
    },
    list(actor, employeeId) {
      visible(actor, employeeId);
      return db.all(`${SELECT} WHERE r.employee_id = ? ORDER BY r.id DESC`, employeeId).map((row) => present(actor, row));
    },
    /** Reviews that this person has to write or can follow. */
    team(actor, cycleId = null) {
      const team = policy.decidesFor(actor);
      return db.all(`${SELECT} WHERE (? IS NULL OR r.cycle_id = ?) ORDER BY r.cycle_id DESC, e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE LIMIT 1000`, cycleId, cycleId)
        .filter((row) => row.employee_id !== actor.employeeId && (team === null || team.includes(row.employee_id)))
        .map((row) => present(actor, row));
    },
    saveSelf(actor, id, input) {
      const values = parse({ text: v.text(5000, { lines: true }), done: v.bool({ fallback: false }) }, input);
      db.tx(() => {
        const row = get(actor, id);
        if (row.employee_id !== actor.employeeId) throw forbidden('Only the person can write the self-assessment.');
        if (row.self_done_at || row.shared_at) throw conflict('The self-assessment was already handed over and cannot be changed any more.');
        db.update('reviews', id, { self_text: values.text, self_done_at: values.done ? clock.now() : null });
        if (!values.done) return;
        audit(actor, 'self-assessment', 'review', id, { employeeId: row.employee_id });
        notifications.send(policy.askedPeople(row.employee_id), { kind: 'review', link: '/team-reviews', exceptId: actor.employeeId, text: text('notice.review_self', { person: row.person, cycle: row.cycle }) });
      });
    },
    assess(actor, id, input) {
      const values = parse({ text: v.text(5000, { lines: true }), rating: v.int(1, 5, { optional: true }), share: v.bool({ fallback: false }) }, input);
      db.tx(() => {
        const row = get(actor, id);
        if (row.employee_id === actor.employeeId || !policy.canDecide(actor, row.employee_id)) throw forbidden('You cannot assess yourself.');
        if (row.shared_at) throw conflict('The assessment was already shared and cannot be changed any more.');
        if (values.share && !values.rating) throw invalidField('rating', 'Please choose a rating from 1 to 5.');
        db.update('reviews', id, {
          manager_text: values.text, rating: values.rating, reviewer_id: actor.employeeId, shared_at: values.share ? clock.now() : null,
        });
        audit(actor, values.share ? 'share' : 'assess', 'review', id, { employeeId: row.employee_id });
        if (values.share) notifications.send([row.employee_id], { kind: 'review', link: '/development', text: text('notice.review_shared', { cycle: row.cycle }) });
      });
    },
    acknowledge(actor, id) {
      db.tx(() => {
        const row = get(actor, id);
        if (row.employee_id !== actor.employeeId || !row.shared_at) throw notFound('This assessment');
        if (row.acknowledged_at) return;
        db.update('reviews', id, { acknowledged_at: clock.now() });
        audit(actor, 'acknowledge', 'review', id, { employeeId: row.employee_id });
      });
    },
  };
  return { goals, reviews };
}
