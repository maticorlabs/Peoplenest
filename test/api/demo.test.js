import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let admin;
let max;
before(async () => {
  ({ app, admin } = await company());
  max = await app.addPerson('Max');
});
after(() => app.done());

const COUNTED = [
  'employees', 'users', 'departments', 'positions', 'candidates', 'candidate_notes', 'leave_requests', 'attendance', 'attendance_corrections', 'expenses', 'payroll_runs', 'payslips', 'pay_components',
  'announcements', 'tickets', 'goals', 'reviews', 'review_cycles', 'tasks', 'checklists', 'notifications', 'salaries', 'work_times', 'demo_records',
];
const counts = () => Object.fromEntries(COUNTED.map((table) => [table, app.db.value(`SELECT count(*) FROM ${table}`)]));

test('demo data contain every role and area, are marked, and disappear completely', async () => {
  const before = counts();
  assert.equal((await admin.get('/api/session')).data.demo, false);
  const loaded = await admin.post('/api/demo');
  assert.equal(loaded.status, 200, loaded.text);
  const during = counts();
  for (const table of COUNTED) assert.ok(during[table] > before[table], table);
  assert.equal((await admin.get('/api/session')).data.demo, true);
  assert.equal((await max.web.get('/api/session')).data.demo, true);
  const { employees } = (await admin.get('/api/employees?state=all')).data;
  assert.ok(employees.filter((row) => row.demo).every((row) => row.last_name.endsWith('(demo)')));
  const users = (await admin.get('/api/users')).data.users.filter((user) => user.name.includes('(demo)'));
  assert.deepEqual([...new Set(users.map((user) => user.role))].sort(), ['admin', 'employee', 'hr']);
  assert.equal(app.db.value("SELECT count(*) FROM payroll_runs WHERE status = 'approved'"), 1);
  assert.equal((await max.web.get('/api/notifications')).data.notifications.length, 0, 'real people are not disturbed');
  assert.equal((await admin.get('/api/notifications')).data.notifications.length, 0);
  assert.equal((await admin.post('/api/demo')).status, 409);

  assert.equal((await admin.del('/api/demo')).status, 200);
  assert.deepEqual(counts(), before);
  assert.equal(app.db.get('PRAGMA foreign_key_check'), undefined);
  assert.equal((await admin.del('/api/demo')).status, 409);
});

test('demo people give nobody additional power', async () => {
  await admin.post('/api/demo');
  const demoAdmin = app.db.get("SELECT u.id, u.employee_id FROM users u WHERE login = 'demo.nina'");
  const demoWorker = app.db.get("SELECT u.id, u.employee_id FROM users u WHERE login = 'demo.mira'");
  assert.equal((await admin.post(`/api/employees/${demoAdmin.employee_id}/account`, {})).status, 409, 'cannot sign in');
  assert.equal((await admin.patch(`/api/users/${demoWorker.id}`, { role: 'admin' })).status, 409);
  const own = app.db.value("SELECT id FROM users WHERE login = 'nora'");
  assert.equal((await admin.patch(`/api/users/${own}`, { role: 'hr' })).status, 409, 'a demo administrator does not count as the second one');
});

test('payrolls with demo data contain demo people only; entries of real people survive the removal', async () => {
  await admin.post(`/api/employees/${max.id}/salary`, { basis: 'monthly', amount: 100, valid_from: '2024-01-01' });
  const { id } = (await admin.post('/api/payroll/runs', { month: '2026-03' })).data;
  assert.equal((await admin.get(`/api/payroll/runs/${id}`)).data.payslips.some((slip) => slip.employee_id === max.id), false);
  const department = app.db.value("SELECT id FROM departments WHERE name = 'Workshop (demo)'");
  const manager = app.db.value("SELECT employee_id FROM users WHERE login = 'demo.jonas'");
  await admin.patch(`/api/employees/${max.id}`, { department_id: department, manager_id: manager });
  const { data } = await admin.del('/api/demo');
  assert.deepEqual(data.kept, ['Workshop (demo)']);
  const row = app.db.get('SELECT department_id, manager_id FROM employees WHERE id = ?', max.id);
  assert.deepEqual({ ...row }, { department_id: department, manager_id: null });
  assert.equal(app.db.value('SELECT count(*) FROM payroll_runs'), 0);
  assert.equal((await admin.post('/api/payroll/runs', { month: '2026-02' })).status, 201);
  assert.equal((await admin.get('/api/demo')).data.possible, false, 'not after a real payroll');
});

test('demo data adapt to other settings and dates', async () => {
  for (const [now, setup] of [['2026-01-01T09:00:00Z', { currency: 'JPY', timezone: 'Asia/Tokyo', working_days: [7] }], ['2026-10-31T23:30:00Z', { currency: 'INR', timezone: 'Asia/Kolkata', working_days: [1, 2, 3, 4, 5, 6] }]]) {
    const other = await company({ now }, setup);
    const reply = await other.admin.post('/api/demo');
    assert.equal(reply.status, 200, reply.text);
    await other.app.done();
  }
});
