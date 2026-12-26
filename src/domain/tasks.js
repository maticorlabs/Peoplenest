import { addDays, daysBetween, formatDate } from '../core/dates.js';
import { conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

const OWNERS = ['employee', 'manager', 'hr'];
const TEMPLATE = {
  name: v.text(80),
  kind: v.oneOf(['onboarding', 'offboarding']),
  items: v.list(v.object({
    title: v.text(120), description: v.text(1000, { optional: true, lines: true }), owner_role: v.oneOf(OWNERS), offset_days: v.int(-365, 365),
  }), 60),
};

const DEFAULT_TEMPLATES = [
  {
    name: 'Joining the company', kind: 'onboarding', items: [
      ['Send the employment contract', 'hr', -14, null],
      ['Prepare workplace, devices and access', 'manager', -5, null],
      ['Create the Peoplenest account and send the invitation link', 'hr', -3, 'On the person\'s page under Account.'],
      ['Complete contact data and emergency contact', 'employee', 1, 'My profile, Contact data.'],
      ['Link WhatsApp', 'employee', 1, 'My profile, WhatsApp. Afterwards you can apply for leave or check in by message.'],
      ['Introduce the team and agree on the first tasks', 'manager', 1, null],
      ['Enter salary and bank account', 'hr', 3, null],
      ['Talk about the first month', 'manager', 30, null],
      ['Hold the probation review', 'manager', 80, null],
    ],
  },
  {
    name: 'Leaving the company', kind: 'offboarding', items: [
      ['Confirm the last working day in writing', 'hr', -30, null],
      ['Plan the handover of tasks', 'manager', -14, null],
      ['Settle remaining leave and open expenses', 'hr', -10, null],
      ['Hand over documents and running work', 'employee', -2, null],
      ['Collect keys, devices and cards', 'manager', 0, null],
      ['Save the last payslips for the person', 'hr', 0, 'Access to Peoplenest ends after the last working day.'],
      ['Prepare the reference letter', 'hr', 7, null],
    ],
  },
];

/** Templates, checklists for a person and single tasks. */
export function createTasks({ db, clock, policy, people, notifications, audit, hooks }) {
  function saveItems(templateId, items) {
    db.run('DELETE FROM template_items WHERE template_id = ?', templateId);
    for (const [position, item] of items.entries()) db.insert('template_items', { template_id: templateId, position, ...item });
  }
  const readTemplate = (id) => {
    const row = db.get('SELECT * FROM checklist_templates WHERE id = ?', id);
    if (!row) throw notFound('This template');
    return { ...row, items: db.all('SELECT title, description, owner_role, offset_days FROM template_items WHERE template_id = ? ORDER BY position', id) };
  };
  const nameFree = (name, except) => {
    if (![undefined, except].includes(db.idByName('checklist_templates', 'name', name))) throw invalidField('name', 'This name is already used.');
  };

  const SELECT = `
    SELECT t.id, t.checklist_id, t.employee_id, t.assignee_id, t.title, t.description, t.due_date, t.done_at,
           e.first_name || ' ' || e.last_name AS person, a.first_name || ' ' || a.last_name AS assignee, c.name AS checklist
    FROM tasks t JOIN employees e ON e.id = t.employee_id LEFT JOIN employees a ON a.id = t.assignee_id LEFT JOIN checklists c ON c.id = t.checklist_id`;
  const present = (row) => ({ ...row, overdue: !row.done_at && row.due_date < policy.today() });

  const service = {
    templates(actor) {
      policy.requireStaff(actor);
      return db.all('SELECT id FROM checklist_templates ORDER BY kind DESC, name COLLATE NOCASE').map((row) => readTemplate(row.id));
    },
    createTemplate(actor, input) {
      policy.requireStaff(actor);
      const { items, ...row } = parse(TEMPLATE, input);
      if (!items.length) throw invalidField('items', 'Please add at least one task.');
      return db.tx(() => {
        nameFree(row.name, 0);
        const id = db.insert('checklist_templates', row);
        saveItems(id, items);
        audit(actor, 'create', 'template', id, { changes: { name: [null, row.name] } });
        return id;
      });
    },
    changeTemplate(actor, id, input) {
      policy.requireStaff(actor);
      const { items, ...row } = parse(TEMPLATE, input);
      if (!items.length) throw invalidField('items', 'Please add at least one task.');
      db.tx(() => {
        const before = readTemplate(id);
        nameFree(row.name, id);
        db.update('checklist_templates', id, row);
        saveItems(id, items);
        audit(actor, 'change', 'template', id, { changes: { name: [before.name, row.name], tasks: [before.items.length, items.length] } });
      });
    },
    removeTemplate(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const { name } = readTemplate(id);
        db.run('DELETE FROM checklist_templates WHERE id = ?', id);
        audit(actor, 'delete', 'template', id, { changes: { name: [name, null] } });
      });
    },

    start(actor, input) {
      policy.requireStaff(actor);
      const { employee_id: employeeId, template_id: templateId } = parse({ employee_id: v.id(), template_id: v.id() }, input);
      return db.tx(() => {
        const template = readTemplate(templateId);
        const person = people.find(employeeId);
        if (!person) throw notFound('This person');
        const anchor = template.kind === 'onboarding' ? person.hire_date : person.last_day;
        if (!anchor) throw conflict('Please enter the last working day of this person first.');
        const running = db.value(
          `SELECT 1 FROM checklists c JOIN tasks t ON t.checklist_id = c.id
           WHERE c.employee_id = ? AND c.name = ? AND t.done_at IS NULL LIMIT 1`, employeeId, template.name,
        );
        if (running) throw conflict('This checklist is already running for this person.');
        const id = db.insert('checklists', { employee_id: employeeId, name: template.name, kind: template.kind, anchor_date: anchor, created_at: clock.now() });
        const groups = new Map();
        for (const item of template.items) {
          const assignee = { employee: person.id, manager: person.manager_id, hr: null }[item.owner_role] ?? null;
          const due = addDays(anchor, item.offset_days);
          db.insert('tasks', {
            checklist_id: id, employee_id: person.id, assignee_id: assignee, title: item.title, description: item.description,
            due_date: due, created_at: clock.now(),
          });
          const group = groups.get(assignee) ?? { count: 0, first: due };
          groups.set(assignee, { count: group.count + 1, first: due < group.first ? due : group.first });
        }
        for (const [assignee, { count, first }] of groups) {
          notifications.send(assignee ? [assignee] : policy.staffIds(), {
            kind: 'task', link: '/tasks', exceptId: actor.employeeId,
            text: text('notice.checklist', { count, name: template.name, person: `${person.first_name} ${person.last_name}`, date: formatDate(first) }),
          });
        }
        audit(actor, 'start', 'checklist', id, { employeeId: person.id, changes: { name: [null, template.name] } });
        return id;
      });
    },
    checklists(actor) {
      policy.requireStaff(actor);
      const today = policy.today();
      return db.all(
        `SELECT c.id, c.name, c.kind, c.anchor_date, c.employee_id, e.first_name || ' ' || e.last_name AS person,
                count(t.id) AS total, count(t.done_at) AS done, coalesce(sum(t.done_at IS NULL AND t.due_date < ?), 0) AS overdue
         FROM checklists c JOIN employees e ON e.id = c.employee_id LEFT JOIN tasks t ON t.checklist_id = c.id
         GROUP BY c.id ORDER BY count(t.id) = count(t.done_at), c.anchor_date DESC`, today,
      );
    },
    removeChecklist(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM checklists WHERE id = ?', id);
        if (!row) throw notFound('This checklist');
        db.run('DELETE FROM checklists WHERE id = ?', id);
        audit(actor, 'delete', 'checklist', id, { employeeId: row.employee_id, changes: { name: [row.name, null] } });
      });
    },

    /** The own tasks; HR also has the common ones and those of people who have left. */
    mine(actor, { done = false } = {}) {
      const staff = isStaff(actor);
      const rows = db.all(
        `${SELECT} WHERE t.done_at IS ${done ? 'NOT NULL' : 'NULL'}
           AND (t.assignee_id = ? OR (? AND (t.assignee_id IS NULL OR a.last_day < ?) AND t.employee_id <> ?))
         ORDER BY ${done ? 't.done_at DESC' : 't.due_date, t.id'} LIMIT 200`, actor.employeeId, staff, policy.today(), policy.isOwnRecordOfHr(actor, actor.employeeId) ? actor.employeeId : 0,
      );
      return rows.map(present);
    },
    /** The person sees only what is assigned to them, not what HR and managers have to do about them. */
    ofPerson(actor, employeeId) {
      const level = policy.requireLevel(actor, employeeId, 'full', 'team', 'self');
      return db.all(`${SELECT} WHERE t.employee_id = ? AND (? OR t.assignee_id = t.employee_id) ORDER BY t.done_at IS NOT NULL, t.due_date, t.id`, employeeId, level !== 'self' && !policy.isOwnRecordOfHr(actor, employeeId)).map(present);
    },
    create(actor, input) {
      const row = parse({
        employee_id: v.id(), assignee_id: v.id({ optional: true }), title: v.text(120),
        description: v.text(1000, { optional: true, lines: true }), due_date: v.date(),
      }, input);
      const level = policy.requireLevel(actor, row.employee_id, 'full', 'team', 'self');
      const assignee = row.assignee_id ?? row.employee_id;
      if (level === 'self' && assignee !== actor.employeeId) throw forbidden('You can create tasks only for yourself.');
      if (level === 'team' && assignee !== row.employee_id && assignee !== actor.employeeId) throw forbidden('Please choose the person or yourself.');
      return db.tx(() => {
        if (!people.find(assignee)) throw invalidField('assignee_id', 'This person does not exist.');
        const id = db.insert('tasks', { ...row, assignee_id: assignee, created_at: clock.now() });
        notifications.send([assignee], {
          kind: 'task', link: '/tasks', exceptId: actor.employeeId, text: text('notice.task', { title: row.title, date: formatDate(row.due_date) }),
        });
        audit(actor, 'create', 'task', id, { employeeId: row.employee_id, changes: { title: [null, row.title] } });
        return id;
      });
    },
    setDone(actor, id, done) {
      return db.tx(() => {
        const task = db.get('SELECT * FROM tasks WHERE id = ?', id);
        if (!task || !(isStaff(actor) || task.assignee_id === actor.employeeId)) throw notFound('This task');
        if (Boolean(task.done_at) === done) return task;
        db.update('tasks', id, { done_at: done ? clock.now() : null, done_by: done ? actor.employeeId : null });
        audit(actor, done ? 'done' : 'reopen', 'task', id, { employeeId: task.employee_id, changes: { title: [task.title, task.title] } });
        return task;
      });
    },
  };

  hooks.companyCreated.push((actor) => {
    for (const { items, ...template } of DEFAULT_TEMPLATES) {
      service.createTemplate(actor, {
        ...template, items: items.map(([title, owner_role, offset_days, description]) => ({ title, owner_role, offset_days, description })),
      });
    }
  });
  // Open tasks move when the first or last working day moves.
  hooks.employeeChanged.push((_actor, before, after) => {
    for (const [kind, field] of [['onboarding', 'hire_date'], ['offboarding', 'last_day']]) {
      if (before[field] === after[field] || !after[field]) continue;
      for (const list of db.all('SELECT * FROM checklists WHERE employee_id = ? AND kind = ?', after.id, kind)) {
        const shift = daysBetween(list.anchor_date, after[field]);
        for (const task of db.all('SELECT id, due_date FROM tasks WHERE checklist_id = ? AND done_at IS NULL', list.id)) {
          db.update('tasks', task.id, { due_date: addDays(task.due_date, shift) });
        }
        db.update('checklists', list.id, { anchor_date: after[field] });
      }
    }
  });
  return service;
}
