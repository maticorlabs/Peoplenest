import { changesBetween } from '../core/audit.js';
import { conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'temporary', 'intern'];

const OWN_FIELDS = {
  personal_email: v.email({ optional: true }),
  phone: v.phone({ optional: true }),
  address: v.text(300, { optional: true, lines: true }),
  emergency_name: v.text(120, { optional: true }),
  emergency_phone: v.phone({ optional: true }),
};

export const EMPLOYEE_FIELDS = {
  number: v.text(20, { optional: true, pattern: /^[\p{L}\p{N}._/-]+$/u, hint: 'Only letters, digits and . _ / - are possible.' }),
  first_name: v.text(80),
  last_name: v.text(80),
  work_email: v.email({ optional: true }),
  ...OWN_FIELDS,
  birth_date: v.date({ optional: true }),
  national_id: v.text(60, { optional: true }),
  bank_account: v.text(60, { optional: true }),
  department_id: v.id({ optional: true }),
  position_id: v.id({ optional: true }),
  manager_id: v.id({ optional: true }),
  employment_type: v.oneOf(EMPLOYMENT_TYPES, { fallback: 'full_time' }),
  weekly_minutes: v.int(0, 10_080, { fallback: 2400 }),
  hire_date: v.date(),
  last_day: v.date({ optional: true }),
  probation_until: v.date({ optional: true }),
};

const TEAM_VIEW = [
  'id', 'number', 'first_name', 'last_name', 'work_email', 'phone', 'department_id', 'position_id', 'manager_id',
  'employment_type', 'weekly_minutes', 'hire_date', 'last_day', 'probation_until', 'department', 'position', 'manager', 'state',
];
const DIRECTORY_VIEW = ['id', 'first_name', 'last_name', 'department_id', 'department', 'position'];
const LIST_VIEW = [...TEAM_VIEW];

const pick = (row, names) => Object.fromEntries(names.map((name) => [name, row[name]]));
export const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const SELECT = `
  SELECT e.*, d.name AS department, p.name AS position, m.first_name || ' ' || m.last_name AS manager
  FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN employees m ON m.id = e.manager_id`;

export function createPeople({ db, clock, policy, audit, accounts, notifications, hooks }) {
  const state = (row) => {
    const today = policy.today();
    if (row.hire_date > today) return 'upcoming';
    return row.last_day && row.last_day < today ? 'left' : 'active';
  };
  const withState = (row) => (row ? { ...row, state: state(row) } : row);
  const find = (id) => withState(db.get(`${SELECT} WHERE e.id = ?`, id));
  const all = () => db.all(`${SELECT} ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE, e.id`).map(withState);

  function nextNumber() {
    const highest = db.value("SELECT max(CAST(number AS INTEGER)) FROM employees WHERE number NOT GLOB '*[^0-9]*' AND length(number) < 10") ?? 0;
    return String(highest + 1);
  }

  /** Rules that concern several fields or other people. */
  function check(actor, row, existing) {
    const exists = (table, id) => db.value(`SELECT 1 FROM ${table} WHERE id = ?`, id);
    if (row.department_id && !exists('departments', row.department_id)) throw invalidField('department_id', 'This department does not exist.');
    if (row.position_id && !exists('positions', row.position_id)) throw invalidField('position_id', 'This position does not exist.');
    if (row.last_day && row.last_day < row.hire_date) throw invalidField('last_day', 'The last day must not be before the first day.');
    if (row.number !== existing?.number && ![undefined, existing?.id].includes(db.idByName('employees', 'number', row.number))) {
      throw invalidField('number', 'This number already belongs to another person.');
    }
    if (row.manager_id && row.manager_id !== existing?.manager_id) {
      if (!exists('employees', row.manager_id)) throw invalidField('manager_id', 'This person does not exist.');
      if (existing && (row.manager_id === existing.id || policy.isAbove(existing.id, row.manager_id))) {
        throw invalidField('manager_id', 'This would make the person their own superior. Please choose somebody else.');
      }
    }
    if (!existing) return;
    const account = accounts.userOf(existing.id);
    if (account?.role === 'admin') {
      const datesChange = row.last_day !== existing.last_day || row.hire_date !== existing.hire_date;
      if (datesChange && actor.role !== 'admin') throw forbidden('Only an administrator can change the first or last day of an administrator.');
      if (row.last_day && row.last_day !== existing.last_day && !accounts.mayLeave(existing.id)) {
        throw conflict('This is the last administrator who can sign in. Please give another person this role first.', 'last_admin');
      }
    }
  }

  const service = {
    find,
    all,
    state,
    name: (id) => {
      const row = db.get('SELECT first_name, last_name FROM employees WHERE id = ?', id);
      return row ? `${row.first_name} ${row.last_name}` : '';
    },

    /** Staff see everybody; others see the active people with name, department and position. */
    list(actor, { q = '', department_id: department, state: wanted = 'active' } = {}) {
      const staff = isStaff(actor);
      const team = staff ? null : new Set(policy.teamOf(actor.employeeId));
      const words = plain(String(q)).split(/\s+/).filter(Boolean);
      const rows = all().filter((row) => {
        if (staff ? wanted !== 'all' && row.state !== wanted : row.state !== 'active') return false;
        if (department && row.department_id !== Number(department)) return false;
        const text = plain([row.first_name, row.last_name, staff ? row.number : '', row.department, row.position].filter(Boolean).join(' '));
        return words.every((word) => text.includes(word));
      });
      return rows.map((row) => {
        const open = staff || team.has(row.id) || row.id === actor.employeeId;
        return { ...pick(row, staff ? LIST_VIEW : DIRECTORY_VIEW), open, demo: policy.isDemo(row.id) };
      });
    },

    read(actor, id) {
      const level = policy.requireLevel(actor, id, 'full', 'team', 'self');
      const row = find(id);
      if (level === 'team') return { level, ...pick(row, TEAM_VIEW) };
      const { created_at, updated_at, ...own } = row;
      const user = accounts.userOf(id);
      return {
        level, ...own,
        account: user ? { id: user.id, login: user.login, role: user.role, active: Boolean(user.active), has_password: Boolean(user.password_hash) } : null,
      };
    },

    create(actor, input) {
      policy.requireStaff(actor);
      const row = parse(EMPLOYEE_FIELDS, input);
      return db.tx(() => {
        row.number ??= nextNumber();
        check(actor, row, null);
        const id = db.insert('employees', { ...row, created_at: clock.now(), updated_at: clock.now() });
        audit(actor, 'create', 'employee', id, { employeeId: id, changes: changesBetween(null, row) });
        for (const hook of hooks.employeeCreated) hook(actor, find(id));
        return id;
      });
    },

    change(actor, id, input) {
      policy.requireStaff(actor);
      policy.requireLevel(actor, id, 'full');
      const { weekly_from: weeklyFrom, ...values } = parse({ ...EMPLOYEE_FIELDS, weekly_from: v.date({ optional: true }) }, input, { partial: true });
      return db.tx(() => {
        const existing = db.get('SELECT * FROM employees WHERE id = ?', id);
        if ('number' in values && !values.number) throw invalidField('number', 'Please fill in this field.');
        const row = { ...existing, ...values };
        check(actor, row, existing);
        const changes = changesBetween(existing, values);
        if (!Object.keys(changes).length) return;
        for (const hook of hooks.employeeChanging) hook(actor, existing, row, { weeklyFrom });
        db.update('employees', id, { ...values, updated_at: clock.now() });
        audit(actor, 'change', 'employee', id, { employeeId: id, changes });
        for (const hook of hooks.employeeChanged) hook(actor, existing, find(id), { weeklyFrom });
        // Redirecting a salary is a known kind of fraud, so the person hears of it at once.
        if (changes.bank_account) notifications.send([id], { kind: 'account', link: '/profile', exceptId: actor.employeeId, text: text('notice.bank_account', { by: actor.name }) });
      });
    },

    /** The few fields everybody keeps up to date personally. */
    changeOwn(actor, input) {
      const values = parse(OWN_FIELDS, input, { partial: true });
      const existing = db.get('SELECT * FROM employees WHERE id = ?', actor.employeeId);
      const changes = changesBetween(existing, values);
      if (!Object.keys(changes).length) return;
      db.tx(() => {
        db.update('employees', existing.id, { ...values, updated_at: clock.now() });
        audit(actor, 'change', 'employee', existing.id, { employeeId: existing.id, changes });
      });
    },

    /** Active people as a flat list; somebody whose superior is not active hangs under the next active one. */
    orgchart() {
      const rows = new Map(all().map((row) => [row.id, row]));
      const active = [...rows.values()].filter((row) => row.state === 'active');
      return active.map((row) => {
        let above = rows.get(row.manager_id);
        for (let depth = 0; above && above.state !== 'active' && depth < 50; depth++) above = rows.get(above.manager_id);
        const usable = above && above.state === 'active' && above.id !== row.id;
        return { id: row.id, name: `${row.first_name} ${row.last_name}`, position: row.position, department: row.department, manager_id: usable ? above.id : null };
      });
    },

    /** Everybody employed at some time between two days, both included. */
    employedBetween: (from, to) => all().filter((row) => row.hire_date <= to && (!row.last_day || row.last_day >= from)),
  };
  return service;
}

/** Departments and positions work alike. */
export function createNamedList({ db, policy, audit }, table, entity, label) {
  const schema = { name: v.text(80) };
  const idOf = (name) => db.all(`SELECT id, name FROM ${table}`).find((row) => row.name.toLowerCase() === name.toLowerCase())?.id;
  const free = (name, except) => {
    // SQLite ignores the case of A to Z only, therefore the comparison happens here.
    if (idOf(name) && idOf(name) !== except) throw invalidField('name', `This ${label} already exists.`);
  };
  const users = ['employees', 'candidates', ...(table === 'departments' ? ['announcements'] : [])];
  const service = {
    list: () => db.all(
      `SELECT t.id, t.name, (SELECT count(*) FROM employees e WHERE e.${entity}_id = t.id) AS people FROM ${table} t ORDER BY t.name COLLATE NOCASE`,
    ),
    create(actor, input) {
      policy.requireStaff(actor);
      const { name } = parse(schema, input);
      return db.tx(() => {
        free(name, 0);
        const id = db.insert(table, { name });
        audit(actor, 'create', entity, id, { changes: { name: [null, name] } });
        return id;
      });
    },
    change(actor, id, input) {
      policy.requireStaff(actor);
      const { name } = parse(schema, input);
      db.tx(() => {
        const row = db.get(`SELECT * FROM ${table} WHERE id = ?`, id);
        if (!row) throw notFound(`This ${label}`);
        free(name, id);
        db.update(table, id, { name });
        audit(actor, 'change', entity, id, { changes: changesBetween(row, { name }) });
      });
    },
    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get(`SELECT * FROM ${table} WHERE id = ?`, id);
        if (!row) throw notFound(`This ${label}`);
        if (users.some((user) => db.value(`SELECT 1 FROM ${user} WHERE ${entity}_id = ? LIMIT 1`, id))) {
          throw conflict(`This ${label} is still in use and cannot be deleted.`);
        }
        db.run(`DELETE FROM ${table} WHERE id = ?`, id);
        audit(actor, 'delete', entity, id, { changes: { name: [row.name, null] } });
      });
    },
    /** Finds a name or creates it; used by the import. */
    ensure(actor, name) {
      return idOf(name) ?? service.create(actor, { name });
    },
  };
  return service;
}
