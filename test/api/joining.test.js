import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let hr;
let lead;
let stranger;
before(async () => {
  ({ app } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  stranger = await app.addPerson('Stefan');
});
after(() => app.done());

const templates = async () => (await hr.web.get('/api/templates')).data.templates;

test('candidates are visible to HR only', async () => {
  const { id } = (await hr.web.post('/api/candidates', { first_name: 'Cara', last_name: 'Neu' })).data;
  const file = (await hr.web.call('POST', `/api/candidates/${id}/documents?name=cv.pdf`, Buffer.from('%PDF-1 cv'))).data.id;
  for (const web of [lead.web, stranger.web]) {
    assert.equal((await web.get('/api/candidates')).status, 403);
    assert.equal((await web.get(`/api/candidates/${id}`)).status, 403);
    assert.equal((await web.post('/api/candidates', { first_name: 'x', last_name: 'y' })).status, 403);
    assert.equal((await web.get(`/api/documents/${file}`)).status, 404);
  }
  assert.equal((await hr.web.get(`/api/documents/${file}`)).status, 200);
});

test('a candidate becomes an employee with checklist exactly once', async () => {
  const { id } = (await hr.web.post('/api/candidates', { first_name: 'Dina', last_name: 'Neu', email: 'dina@example.com' })).data;
  await hr.web.post(`/api/candidates/${id}/notes`, { body: 'Good talk' });
  await hr.web.call('POST', `/api/candidates/${id}/documents?name=cv.pdf`, Buffer.from('%PDF-1 cv'));
  const template = (await templates()).find((entry) => entry.kind === 'onboarding');
  const data = { hire_date: '2026-04-01', manager_id: lead.id, template_id: template.id };
  assert.equal((await hr.web.post(`/api/candidates/${id}/convert`, data)).status, 409, 'not in the stage offer');
  assert.equal((await hr.web.patch(`/api/candidates/${id}`, { stage: 'hired' })).status, 400, 'hired only through the conversion');
  await hr.web.patch(`/api/candidates/${id}`, { stage: 'offer' });
  const replies = await Promise.all([1, 2].map(() => hr.web.post(`/api/candidates/${id}/convert`, data)));
  assert.equal(replies[0].data.employee_id, replies[1].data.employee_id);
  const employee = replies[0].data.employee_id;
  assert.equal(app.db.value("SELECT count(*) FROM employees WHERE first_name = 'Dina'"), 1);
  assert.equal(app.db.value('SELECT count(*) FROM checklists WHERE employee_id = ?', employee), 1);
  assert.equal(app.db.value('SELECT count(*) FROM documents WHERE employee_id = ?', employee), 1);
  assert.equal((await hr.web.del(`/api/candidates/${id}`)).status, 409);

  const tasks = (await hr.web.get(`/api/employees/${employee}/tasks`)).data.tasks;
  assert.equal(tasks.length, template.items.length);
  assert.equal(tasks.find((task) => task.title.startsWith('Link WhatsApp')).due_date, '2026-04-02');
  assert.equal(tasks.find((task) => task.title.startsWith('Prepare workplace')).assignee_id, lead.id);
  assert.equal(tasks.find((task) => task.title.startsWith('Send the employment')).assignee_id, null);

  await hr.web.patch(`/api/employees/${employee}`, { hire_date: '2026-04-11' });
  const moved = (await hr.web.get(`/api/employees/${employee}/tasks`)).data.tasks;
  assert.equal(moved.find((task) => task.title.startsWith('Link WhatsApp')).due_date, '2026-04-12', 'open tasks move with the first day');
  assert.equal((await hr.web.post('/api/checklists', { employee_id: employee, template_id: template.id })).status, 409, 'already running');
});

test('only the owner of a task or HR can finish it', async () => {
  const mine = (await lead.web.get('/api/tasks')).data.tasks;
  assert.ok(mine.length > 0);
  assert.ok(mine.every((task) => task.assignee_id === lead.id));
  const [task] = mine;
  assert.equal((await stranger.web.post(`/api/tasks/${task.id}/done`, { done: true })).status, 404);
  assert.equal((await stranger.web.get('/api/tasks')).data.tasks.length, 0);
  assert.equal((await lead.web.post(`/api/tasks/${task.id}/done`, { done: true })).status, 200);
  assert.equal((await lead.web.post(`/api/tasks/${task.id}/done`, { done: true })).status, 200, 'twice does no harm');
  assert.equal((await lead.web.get('/api/tasks?done=1')).data.tasks[0].id, task.id);
  const list = (await hr.web.get('/api/checklists')).data.checklists[0];
  assert.equal(list.done, 1);
  const { employee_id: about } = task;
  app.db.insert('users', { employee_id: about, login: 'dina', role: 'employee', created_at: 0, password_hash: 'x' });
  const dina = app.accounts.actorOf(app.accounts.userOf(about));
  const seen = app.tasks.ofPerson(dina, about);
  assert.ok(seen.length > 0 && seen.every((entry) => entry.assignee_id === about), 'the person does not see what others have to do about them');
  const common = (await hr.web.get('/api/tasks')).data.tasks;
  assert.ok(common.every((entry) => entry.assignee_id === null || entry.assignee_id === hr.id));
});

test('managers create tasks only for their team, others only for themselves', async () => {
  const report = await app.addPerson('Rolf', { manager_id: lead.id });
  const task = { title: 'Write report', due_date: '2026-03-01' };
  assert.equal((await lead.web.post('/api/tasks', { ...task, employee_id: report.id })).status, 201);
  assert.equal((await lead.web.post('/api/tasks', { ...task, employee_id: report.id, assignee_id: stranger.id })).status, 403);
  assert.equal((await lead.web.post('/api/tasks', { ...task, employee_id: stranger.id })).status, 404);
  assert.equal((await report.web.post('/api/tasks', { ...task, employee_id: report.id, assignee_id: lead.id })).status, 403);
  assert.equal((await report.web.post('/api/tasks', { ...task, employee_id: report.id })).status, 201);
  const tasks = (await report.web.get('/api/tasks')).data.tasks;
  assert.ok(tasks.every((entry) => entry.overdue));
  const { unread, notifications } = (await report.web.get('/api/notifications')).data;
  assert.equal(unread, 1, 'only the task from the manager is announced');
  assert.match(notifications[0].text, /Write report, due 1 Mar 2026/);
  await stranger.web.post('/api/notifications/read', { up_to: notifications[0].id });
  assert.equal((await report.web.get('/api/notifications')).data.unread, 1, 'others cannot mark them');
  await report.web.post('/api/notifications/read', { up_to: notifications[0].id });
  assert.equal((await report.web.get('/api/notifications')).data.unread, 0);
});

test('templates are checked and leaving needs a last day', async () => {
  const item = { title: 'Keys', owner_role: 'manager', offset_days: 0 };
  assert.equal((await hr.web.post('/api/templates', { name: 'Exit', kind: 'offboarding', items: [] })).status, 400);
  assert.equal((await hr.web.post('/api/templates', { name: 'Exit', kind: 'offboarding', items: [{ ...item, owner_role: 'boss' }] })).status, 400);
  assert.equal((await lead.web.post('/api/templates', { name: 'Exit', kind: 'offboarding', items: [item] })).status, 403);
  const { id } = (await hr.web.post('/api/templates', { name: 'Exit', kind: 'offboarding', items: [item] })).data;
  assert.equal((await hr.web.post('/api/checklists', { employee_id: stranger.id, template_id: id })).status, 409);
  await hr.web.patch(`/api/employees/${stranger.id}`, { last_day: '2026-05-31' });
  assert.equal((await hr.web.post('/api/checklists', { employee_id: stranger.id, template_id: id })).status, 201);
  const [task] = (await hr.web.get(`/api/employees/${stranger.id}/tasks`)).data.tasks;
  assert.deepEqual([task.due_date, task.assignee_id], ['2026-05-31', null], 'without manager the task goes to HR');
  assert.equal((await hr.web.del(`/api/templates/${id}`)).status, 200);
  assert.equal((await hr.web.get(`/api/employees/${stranger.id}/tasks`)).data.tasks.length, 1, 'running lists stay');
});

test('nothing personal about an applicant is left after the deletion', async () => {
  const { id } = (await hr.web.post('/api/candidates', { first_name: 'Quirina', last_name: 'Zwack', email: 'quirina@example.test', phone: '+49 30 7654321' })).data;
  await hr.web.patch(`/api/candidates/${id}`, { last_name: 'Zwackel', stage: 'interview' });
  await hr.web.post(`/api/candidates/${id}/notes`, { body: 'Quirina was friendly' });
  assert.equal((await hr.web.del(`/api/candidates/${id}`)).status, 200);
  for (const { name } of app.db.all("SELECT name FROM sqlite_schema WHERE type = 'table'")) assert.doesNotMatch(JSON.stringify(app.db.all(`SELECT * FROM ${name}`)), /Quirina|Zwack|7654321/, name);
  assert.match(app.db.value("SELECT group_concat(changes) FROM audit_log WHERE entity = 'candidate' AND entity_id = ?", id), /"stage":\["new","interview"\]/);
});
