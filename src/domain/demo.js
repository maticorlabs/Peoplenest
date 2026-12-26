import { hashPassword, randomToken } from '../core/crypto.js';
import { addDays, addMonths, eachDay, monthStart, weekday, zonedToUtc } from '../core/dates.js';
import { AppError, conflict } from '../core/errors.js';
import { leaveYearOf } from './leave-rules.js';

const MARK = ' (demo)';
/** first name, last name, role, position, department, superior, weekly hours, type, salary basis and amount in whole units */
const PEOPLE = {
  nina: ['Nina', 'Falk', 'admin', 'Managing director', 'office', null, 40, 'full_time', 'monthly', 6200],
  clara: ['Clara', 'Stein', 'hr', 'HR manager', 'office', 'nina', 32, 'part_time', 'monthly', 4100],
  jonas: ['Jonas', 'Weber', 'employee', 'Workshop manager', 'workshop', 'nina', 40, 'full_time', 'monthly', 4600],
  mira: ['Mira', 'Novak', 'employee', 'Fitter', 'workshop', 'jonas', 40, 'full_time', 'hourly', 24],
  tariq: ['Tariq', 'Aziz', 'employee', 'Fitter', 'workshop', 'jonas', 40, 'full_time', 'monthly', 3400],
  elif: ['Elif', 'Kaya', 'employee', 'Apprentice', 'workshop', 'jonas', 40, 'intern', 'monthly', 1100],
  paul: ['Paul', 'Lindner', 'employee', 'Clerk', 'office', 'clara', 20, 'part_time', 'monthly', 1650],
};
/** Tables of which demo entries are recorded, in the order in which they are removed. */
const TABLES = ['payroll_runs', 'review_cycles', 'announcements', 'candidates', 'employees', 'pay_components', 'positions', 'departments'];

/** Fictional people and transactions for trying things out. They are recorded and can be removed completely. */
export function createDemo(app) {
  const { db, clock, settings, policy, audit, scrypt, accounts } = app;
  const present = () => db.value('SELECT 1 FROM demo_records LIMIT 1') === 1;
  const obstacle = () => {
    if (present()) return 'The demo data are already loaded.';
    if (db.value('SELECT 1 FROM payroll_runs LIMIT 1')) return 'Demo data can only be loaded before the first payroll.';
    return null;
  };

  function build(actor, password) {
    const mark = (table, id) => {
      db.run('INSERT OR IGNORE INTO demo_records (table_name, record_id) VALUES (?, ?)', table, id);
      return id;
    };
    const zone = settings.get('timezone');
    const today = policy.today();
    const lastMonth = addMonths(today.slice(0, 7), -1);
    const working = settings.get('working_days');
    const isWorkday = (date) => working.includes(weekday(date)) && !db.value('SELECT 1 FROM holidays WHERE date = ?', date);
    const workday = (date, step = 1) => {
      let day = date;
      for (let i = 0; i < 60 && !isWorkday(day); i++) day = addDays(day, step);
      return day;
    };
    const at = (date, time) => zonedToUtc(date, time, zone);
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: settings.get('currency') }).resolvedOptions().maximumFractionDigits;
    const unit = 10 ** digits;
    const hired = `${Number(today.slice(0, 4)) - 2}-04-01`;

    const departments = { office: 'Office', workshop: 'Workshop' };
    for (const key of Object.keys(departments)) departments[key] = mark('departments', app.departments.create(actor, { name: departments[key] + MARK }));
    const ids = {};
    const actors = {};
    for (const [key, [first, last, role, position, department, superior, hours, type, basis, amount]] of Object.entries(PEOPLE)) {
      const positionId = mark('positions', app.positions.ensure(actor, position + MARK));
      const id = app.people.create(actor, {
        first_name: first, last_name: last + MARK, department_id: departments[department], position_id: positionId, manager_id: superior ? ids[superior] : null,
        weekly_minutes: hours * 60, employment_type: type, hire_date: hired, work_email: `${key}@demo.example`,
      });
      ids[key] = mark('employees', id);
      // Nobody knows this password: demo people are used in the simulator.
      db.insert('users', { employee_id: id, login: `demo.${key}`, role, password_hash: password, created_at: clock.now() });
      actors[key] = { ...accounts.actorOf(accounts.userOf(id)), demoOnly: true };
      db.insert('salaries', { employee_id: id, basis, amount: amount * unit, valid_from: hired, created_at: clock.now() });
    }
    const upcoming = mark('employees', app.people.create(actor, {
      first_name: 'Sofia', last_name: `Rossi${MARK}`, department_id: departments.office, manager_id: ids.clara, hire_date: workday(addDays(today, 14)), work_email: 'sofia@demo.example',
    }));
    const template = db.get("SELECT id FROM checklist_templates WHERE kind = 'onboarding' ORDER BY id LIMIT 1");
    if (template) app.tasks.start(actor, { employee_id: upcoming, template_id: template.id });

    // Working times of last month and this month until yesterday, with small differences.
    const away = new Map([['tariq', [workday(`${lastMonth}-10`)]], ['mira', [workday(`${lastMonth}-17`), workday(`${lastMonth}-18`)]]]);
    const days = eachDay(monthStart(lastMonth), addDays(today, -1)).filter(isWorkday);
    for (const [index, key] of Object.keys(PEOPLE).entries()) {
      const minutes = Math.round((PEOPLE[key][6] * 60) / working.length);
      for (const [number, date] of days.entries()) {
        if (away.get(key)?.includes(date)) continue;
        const start = at(date, '08:00') + (((number * 7 + index * 5) % 13) - 4) * 60_000;
        const end = start + (minutes + ((number * 11 + index * 3) % 21) - 8) * 60_000;
        if (end > clock.now()) continue;
        db.insert('attendance', { employee_id: ids[key], work_date: date, check_in: start, check_out: end, source: 'web' });
      }
    }

    // Leave: taken last month, planned, and two requests that wait for a decision.
    const types = Object.fromEntries(app.leave.types(actor).map((type) => [type.name, type]));
    const tracked = Object.values(types).find((type) => type.tracks_balance && type.active) ?? Object.values(types)[0];
    const unpaid = Object.values(types).find((type) => !type.paid && type.active);
    const known = leaveYearOf(monthStart(lastMonth), settings.get('leave_year_start')) >= settings.get('leave_first_year');
    const leave = (key, type, from, to, more = {}) => type && app.leave.request(actors[key], { type_id: type.id, start_date: from, end_date: to, ...more });
    if (known) {
      for (const [key, type] of [['tariq', unpaid], ['mira', tracked]]) {
        const [from, to = from] = away.get(key);
        const id = leave(key, type, from, to);
        if (id) app.leave.decide(actors.jonas, id, { approve: true });
      }
    }
    if (tracked) {
      const first = workday(addDays(today, 21));
      app.leave.decide(actors.clara, leave('paul', tracked, workday(addDays(today, 7)), workday(addDays(today, 7))), { approve: true });
      leave('mira', tracked, first, workday(addDays(first, 4), -1) < first ? first : workday(addDays(first, 4), -1), { note: 'Family visit' });
      leave('elif', tracked, workday(addDays(today, 9)), workday(addDays(today, 9)), { start_part: 'pm' });
    }
    const missing = days.at(-1);
    if (missing) {
      db.run('DELETE FROM attendance WHERE employee_id = ? AND work_date = ?', ids.elif, missing);
      app.attendance.correct(actors.elif, { work_date: missing, check_in: '08:00', check_out: '16:00', reason: 'I forgot to check in.' });
    }

    // Expenses in different states.
    const expense = (key, category, description, amount, date) => app.expenses.create(actors[key], { category, description, amount: amount * unit, spent_on: date });
    const paid = expense('jonas', 'travel', 'Train to a supplier', 64, addDays(today, -20));
    app.expenses.decide(actors.nina, paid, { approve: true });
    app.expenses.markPaid(actors.clara, paid);
    app.expenses.decide(actors.jonas, expense('mira', 'office', 'Work gloves', 23, addDays(today, -9)), { approve: true });
    expense('tariq', 'meals', 'Lunch on the building site', 18, addDays(today, -3));

    // Payroll of last month with two components.
    const component = (name, kind, calc, value) => mark('pay_components', app.payroll.createComponent(actor, { name: name + MARK, kind, calc, value }));
    const pension = component('Pension fund', 'deduction', 'percent_gross', 500);
    const travel = component('Travel allowance', 'earning', 'fixed', 45 * unit);
    for (const id of Object.values(ids)) app.payroll.assignComponent(actor, id, { component_id: pension, assigned: true });
    app.payroll.assignComponent(actor, ids.tariq, { component_id: travel, assigned: true });
    const run = mark('payroll_runs', app.payroll.create(actor, { month: lastMonth }));
    app.payroll.approve(actor, run);

    // Recruitment, communication and development.
    for (const [first, last, stage, source] of [['Ines', 'Moreau', 'new', 'Job portal'], ['Felix', 'Brandt', 'interview', 'Recommendation'], ['Amara', 'Okafor', 'offer', 'Website']]) {
      const id = mark('candidates', app.recruitment.create(actor, { first_name: first, last_name: last + MARK, email: `${first.toLowerCase()}@demo.example`, source }));
      if (stage !== 'new') app.recruitment.change(actor, id, { stage });
      if (stage === 'interview') app.recruitment.addNote(actor, id, { body: 'Good first talk, invited for a trial day.' });
    }
    mark('announcements', app.announcements.publish(actors.clara, {
      title: `Summer party${MARK}`, body: 'The summer party takes place in the workshop yard. Families are welcome.', department_id: departments.workshop,
    }));
    const question = app.tickets.ask(actors.tariq, { subject: 'Confirmation of employment', body: 'I need a confirmation for my landlord. Who can write it?' });
    app.tickets.reply(actors.clara, question, { body: 'I will prepare it. You will find it in your documents tomorrow.' });
    app.tickets.ask(actors.mira, { subject: 'New safety shoes', body: 'My shoes are worn out. How do I get new ones?' });
    const goal = app.development.goals.create(actors.jonas, ids.mira, { title: 'Forklift licence', due_date: addDays(today, 60) });
    app.development.goals.change(actors.mira, goal, { progress: 40 });
    app.tasks.create(actors.jonas, { employee_id: ids.tariq, title: 'Check the fire extinguishers', due_date: addDays(today, 3) });
    const cycle = mark('review_cycles', app.development.reviews.start(actor, { name: `Yearly review ${today.slice(0, 4)}${MARK}`, due_date: addDays(today, 30), department_id: departments.workshop }));
    const review = db.value('SELECT id FROM reviews WHERE cycle_id = ? AND employee_id = ?', cycle, ids.mira);
    app.development.reviews.saveSelf(actors.mira, review, { text: 'I have learned to work with the new machine and would like to take the forklift licence.', done: true });
    // The chats begin empty.
    db.run('DELETE FROM notifications WHERE employee_id = ?', actor.employeeId);
    return Object.keys(ids).length + 1;
  }

  return {
    state(actor) {
      policy.requireAdmin(actor);
      const reason = obstacle();
      return { loaded: present(), possible: !reason, reason };
    },
    present,
    async load(actor) {
      policy.requireAdmin(actor);
      const password = await hashPassword(randomToken(), scrypt);
      return db.tx(() => {
        const reason = obstacle();
        if (reason) throw conflict(reason);
        const before = db.value('SELECT coalesce(max(id), 0) FROM notifications');
        let people;
        try {
          people = app.notifications.quietly(() => build(actor, password));
        } catch (error) {
          if (error instanceof AppError) throw conflict(`The demo data do not fit the present settings: ${error.message}`);
          throw error;
        }
        audit(actor, 'load', 'demo', null, { changes: { people: [null, people] } });
        return { people, notices: db.value('SELECT coalesce(max(id), 0) FROM notifications') - before };
      });
    },
    /** Deletes only recorded entries. What real people use in the meantime stays. */
    remove(actor) {
      policy.requireAdmin(actor);
      return db.tx(() => {
        if (!present()) throw conflict('No demo data are loaded.');
        const used = {
          departments: ['employees', 'candidates', 'announcements'].map((table) => [table, 'department_id']), positions: [['employees', 'position_id'], ['candidates', 'position_id']],
          pay_components: [['employee_components', 'component_id']],
        };
        const kept = [];
        db.run("DELETE FROM announcements WHERE author_id IN (SELECT record_id FROM demo_records WHERE table_name = 'employees')");
        for (const table of TABLES) {
          for (const { record_id: id } of db.all('SELECT record_id FROM demo_records WHERE table_name = ?', table)) {
            if ((used[table] ?? []).some(([other, column]) => db.value(`SELECT 1 FROM ${other} WHERE ${column} = ? LIMIT 1`, id))) {
              kept.push(db.value(`SELECT name FROM ${table} WHERE id = ?`, id));
            } else db.run(`DELETE FROM ${table} WHERE id = ?`, id);
          }
        }
        db.run('DELETE FROM demo_records');
        audit(actor, 'remove', 'demo', null, { changes: { kept: [null, kept.join(', ') || null] } });
        return { kept: kept.filter(Boolean) };
      });
    },
  };
}
