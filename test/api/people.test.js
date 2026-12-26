import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let admin;
let hr;
let lead;
let worker;
let stranger;
before(async () => {
  ({ app, admin } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  worker = await app.addPerson('Willi', {
    manager_id: lead.id, birth_date: '1990-05-05', address: 'Secret Street 1', bank_account: 'DE00 1234', national_id: 'ID-77',
    phone: '+49 30 1', emergency_name: 'Mum',
  });
  stranger = await app.addPerson('Stefan');
});
after(() => app.done());

test('each role sees exactly its part of a record', async () => {
  const path = `/api/employees/${worker.id}`;
  const secrets = ['Secret Street', 'DE00', 'ID-77', '1990-05-05', 'Mum'];
  const full = await hr.web.get(path);
  for (const text of secrets) assert.ok(full.text.includes(text), text);
  const own = await worker.web.get(path);
  assert.equal(own.data.level, 'self');
  assert.ok(own.text.includes('Secret Street'));
  const team = await lead.web.get(path);
  assert.equal(team.data.level, 'team');
  for (const text of [...secrets, 'account', 'login']) assert.equal(team.text.includes(text), false, text);
  assert.equal((await stranger.web.get(path)).status, 404);
  assert.equal((await worker.web.get(`/api/employees/${lead.id}`)).status, 404, 'not upwards');
  assert.equal((await stranger.web.get('/api/employees/99999')).status, 404);
});

test('the directory shows employees names and positions only', async () => {
  const { data, text } = await stranger.web.get('/api/employees?state=all');
  assert.ok(data.employees.length >= 5);
  assert.equal(text.includes('+49 30 1'), false);
  assert.deepEqual(Object.keys(data.employees[0]).sort(), ['demo', 'department', 'department_id', 'first_name', 'id', 'last_name', 'open', 'position']);
  assert.equal((await lead.web.get('/api/employees')).data.employees.find((row) => row.id === worker.id).open, true);
});

test('only HR creates and changes records, unknown fields are refused', async () => {
  const data = { first_name: 'Neu', last_name: 'Person', hire_date: '2026-04-01' };
  assert.equal((await lead.web.post('/api/employees', data)).status, 403);
  assert.equal((await worker.web.patch(`/api/employees/${worker.id}`, { first_name: 'Chef' })).status, 403);
  assert.equal((await lead.web.patch(`/api/employees/${worker.id}`, { manager_id: null })).status, 403);
  assert.equal((await hr.web.post('/api/employees', { ...data, role: 'admin' })).data.error.fields.role.length > 0, true);
  assert.equal((await hr.web.post('/api/employees', { ...data, id: 1 })).status, 400);
  const reply = await hr.web.post('/api/employees', data);
  assert.equal(reply.status, 201);
  const row = (await hr.web.get(`/api/employees/${reply.data.id}`)).data;
  assert.equal(row.state, 'upcoming');
  assert.ok(Number(row.number) > 0);
  assert.equal((await hr.web.post('/api/employees', { ...data, number: row.number })).data.error.fields.number.length > 0, true);
  assert.equal((await hr.web.patch(`/api/employees/${reply.data.id}`, { last_day: '2026-03-01' })).status, 400);
});

test('employees change only their own contact data', async () => {
  assert.equal((await worker.web.patch('/api/profile', { phone: '+49 30 999' })).status, 200);
  assert.equal((await worker.web.patch('/api/profile', { bank_account: 'X' })).status, 400);
  assert.equal((await worker.web.patch('/api/profile', { weekly_minutes: 1 })).status, 400);
  const row = (await hr.web.get(`/api/employees/${worker.id}`)).data;
  assert.equal(row.phone, '+49 30 999');
  assert.equal(row.bank_account, 'DE00 1234');
});

test('a reporting line can never form a loop', async () => {
  assert.equal((await hr.web.patch(`/api/employees/${lead.id}`, { manager_id: worker.id })).status, 400);
  assert.equal((await hr.web.patch(`/api/employees/${lead.id}`, { manager_id: lead.id })).status, 400);
  assert.equal((await hr.web.patch(`/api/employees/${lead.id}`, { manager_id: 99999 })).status, 400);
  assert.equal((await hr.web.patch(`/api/employees/${lead.id}`, { manager_id: app.adminId })).status, 200);
});

test('HR cannot end the employment of an administrator, and the last administrator stays', async () => {
  assert.equal((await hr.web.patch(`/api/employees/${app.adminId}`, { last_day: '2026-03-01' })).status, 403);
  assert.equal((await admin.patch(`/api/employees/${app.adminId}`, { last_day: '2026-12-31' })).data.error.code, 'last_admin');
});

test('search finds names without accents, number, department and position', async () => {
  const department = (await hr.web.post('/api/departments', { name: 'Müllerei' })).data.id;
  const position = (await hr.web.post('/api/positions', { name: 'Bäcker' })).data.id;
  await hr.web.patch(`/api/employees/${stranger.id}`, { department_id: department, position_id: position });
  for (const q of ['mullerei', 'BACKER', 'stefan mus', 'Muster Stefan']) {
    const { employees } = (await hr.web.get(`/api/employees?q=${encodeURIComponent(q)}`)).data;
    assert.deepEqual(employees.map((row) => row.id), [stranger.id], q);
  }
  assert.equal((await hr.web.post('/api/departments', { name: 'MÜLLEREI' })).status, 400, 'upper and lower case are the same name');
  assert.equal((await hr.web.del(`/api/departments/${department}`)).status, 409);
  assert.equal((await worker.web.post('/api/positions', { name: 'x' })).status, 403);
});

test('the organisation chart shows every active person once with name and position only', async () => {
  const { data } = await worker.web.get('/api/orgchart');
  const ids = data.people.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, app.db.value("SELECT count(*) FROM employees WHERE hire_date <= '2026-03-02' AND last_day IS NULL"));
  assert.deepEqual(Object.keys(data.people[0]).sort(), ['department', 'id', 'manager_id', 'name', 'position']);
  await admin.patch(`/api/employees/${lead.id}`, { last_day: '2026-03-01' });
  const after = (await worker.web.get('/api/orgchart')).data.people;
  assert.equal(after.some((row) => row.id === lead.id), false);
  assert.equal(after.find((row) => row.id === worker.id).manager_id, app.adminId, 'moves under the next active superior');
  await admin.patch(`/api/employees/${lead.id}`, { last_day: null });
});

test('documents are checked by content and shown only to entitled people', async () => {
  const path = `/api/employees/${worker.id}/documents`;
  const pdf = Buffer.from('%PDF-1.7 contract');
  const hidden = (await hr.web.call('POST', `${path}?name=..%2F..%2Fcontract.exe`, pdf)).data.id;
  const shown = (await hr.web.call('POST', `${path}?name=Guide.pdf&visible=1`, pdf)).data.id;
  assert.equal((await hr.web.call('POST', `${path}?name=a.pdf`, Buffer.from([0x4d, 0x5a, 0, 0]))).status, 400);
  assert.equal((await hr.web.call('POST', `${path}?name=a.txt`, Buffer.alloc(10 * 1024 * 1024 + 1, 65))).status, 413);
  assert.equal((await worker.web.call('POST', `${path}?name=a.pdf`, pdf)).status, 403);
  assert.deepEqual((await worker.web.get(path)).data.documents.map((row) => row.id), [shown]);
  assert.equal((await lead.web.get(path)).status, 404);
  assert.equal((await worker.web.get(`/api/documents/${hidden}`)).status, 404);
  assert.equal((await lead.web.get(`/api/documents/${shown}`)).status, 404);
  assert.equal((await stranger.web.get(`/api/documents/${shown}`)).status, 404);
  const file = await hr.web.get(`/api/documents/${hidden}`);
  assert.deepEqual(file.bytes, pdf);
  assert.match(file.headers.get('content-disposition'), /^attachment; filename="contract.exe.pdf"/);
  assert.match(file.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await hr.web.patch(`/api/documents/${hidden}`, { visible_to_employee: true })).status, 200);
  assert.equal((await worker.web.get(`/api/documents/${hidden}`)).status, 200);
  assert.equal((await worker.web.del(`/api/documents/${hidden}`)).status, 403);
  assert.equal((await hr.web.del(`/api/documents/${hidden}`)).status, 200);
});

test('CSV import shows errors with row numbers and saves everything or nothing', async () => {
  const csv = (text) => Buffer.from(text);
  const people = () => app.db.value('SELECT count(*) FROM employees');
  const count = people();
  const good = 'number;first_name;last_name;hire_date;department;manager_number;weekly_hours\n900;Ana;Neu;01.03.2026;Lager;901;38,5\n901;Bo;Neu;2026-03-01;Lager;;40\n';
  assert.equal((await worker.web.call('POST', '/api/import', csv(good))).status, 403);
  const preview = (await hr.web.call('POST', '/api/import', csv(good))).data;
  assert.deepEqual([preview.created, preview.errors.length, preview.saved], [2, 0, false]);
  assert.equal(people(), count);
  assert.equal(app.db.value("SELECT count(*) FROM departments WHERE name = 'Lager'"), 0);

  const wrong = `${good}902;Cy;;2026-03-01;;;\n903;Di;Neu;03/04/2026;;;\n900;Ana;Twice;2026-03-01;;;\n904;Ed;Neu;2026-03-01;;777;40\n`;
  const failed = (await hr.web.call('POST', '/api/import?commit=1', csv(wrong))).data;
  assert.equal(failed.saved, false);
  assert.deepEqual(failed.errors.map((error) => error.line), [4, 5, 6, 7]);
  assert.equal(people(), count);

  assert.equal((await hr.web.call('POST', '/api/import?commit=1', csv(good))).data.saved, true);
  const ana = app.db.get("SELECT * FROM employees WHERE number = '900'");
  assert.equal(ana.hire_date, '2026-03-01');
  assert.equal(ana.weekly_minutes, 2310);
  assert.equal(ana.manager_id, app.db.value("SELECT id FROM employees WHERE number = '901'"));

  const update = (await hr.web.call('POST', '/api/import?commit=1', csv('number,last_name,first_name\n900,Changed,\n'))).data;
  assert.deepEqual([update.created, update.changed], [0, 1]);
  assert.equal(app.db.value("SELECT first_name || ' ' || last_name FROM employees WHERE number = '900'"), 'Ana Changed');
  assert.equal((await hr.web.call('POST', '/api/import', csv('number,role\n900,admin\n'))).status, 400, 'roles cannot be imported');
});

test('the export can be imported again and contains no formulas', async () => {
  await hr.web.patch(`/api/employees/${stranger.id}`, { address: '=HYPERLINK("http://x")', phone: '+49 30 5' });
  const file = await hr.web.get('/api/export/employees');
  assert.ok(file.text.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.ok(file.text.includes("'+49 30 5"));
  assert.equal((await lead.web.get('/api/export/employees')).status, 403);
  const again = (await hr.web.call('POST', '/api/import?commit=1', file.bytes)).data;
  assert.deepEqual([again.saved, again.created, again.errors], [true, 0, []]);
  assert.equal(app.db.value('SELECT address FROM employees WHERE id = ?', stranger.id), '=HYPERLINK("http://x")');
});

test('people in HR do not manage their own confidential record', async () => {
  const path = `/api/employees/${hr.id}/documents`;
  const upload = (web, visible) => web.call('POST', `${path}?name=note.txt&visible=${visible}`, Buffer.from('Confidential'));
  assert.equal((await upload(hr.web, 0)).status, 403);
  const hidden = (await upload(admin, 0)).data.id;
  const shown = (await upload(admin, 1)).data.id;
  assert.deepEqual((await hr.web.get(path)).data.documents.map((row) => row.id), [shown]);
  assert.equal((await hr.web.get(`/api/documents/${hidden}`)).status, 404);
  assert.equal((await hr.web.get(`/api/documents/${shown}`)).status, 200);
  assert.equal((await hr.web.patch(`/api/documents/${hidden}`, { visible_to_employee: true })).status, 403);
  assert.equal((await hr.web.del(`/api/documents/${hidden}`)).status, 403);
  assert.equal((await admin.get(`/api/documents/${hidden}`)).status, 200);

  await admin.post('/api/tasks', { employee_id: hr.id, assignee_id: app.adminId, title: 'Prepare a talk', due_date: '2026-12-01' });
  app.db.insert('tasks', { employee_id: hr.id, title: 'Common task about HR', due_date: '2026-12-01', created_at: 0 });
  assert.equal((await hr.web.get(`/api/employees/${hr.id}/tasks`)).data.tasks.length, 0);
  assert.equal((await hr.web.get('/api/tasks')).data.tasks.some((row) => row.title.startsWith('Common')), false);
  assert.equal((await admin.get('/api/tasks')).data.tasks.some((row) => row.title.startsWith('Common')), true);
});
