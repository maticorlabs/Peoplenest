import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let admin;
let hr;
let lead;
let max;
let types;
before(async () => {
  ({ app, admin } = await company({ now: '2026-02-20T09:00:00Z' }));
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  max = await app.addPerson('Max', { manager_id: lead.id });
  types = Object.fromEntries((await admin.get('/api/leave/types')).data.types.map((type) => [type.name, type.id]));
});
after(() => app.done());

const salary = (web, id, amount, more = {}) => web.post(`/api/employees/${id}/salary`, { basis: 'monthly', amount, valid_from: '2024-01-01', ...more });
const read = async (id) => (await hr.web.get(`/api/payroll/runs/${id}`)).data;
const slipOf = (run, person) => run.payslips.find((slip) => slip.employee_id === person.id);

test('only HR enters salaries, nobody the own one, and managers never see them', async () => {
  for (const web of [max.web, lead.web]) assert.equal((await salary(web, max.id, 1)).status, 403);
  assert.equal((await salary(hr.web, max.id, 300_000)).status, 201);
  assert.equal((await salary(hr.web, hr.id, 999_999)).status, 403);
  assert.equal((await salary(admin, hr.id, 400_000)).status, 201);
  assert.equal((await salary(admin, app.adminId, 500_000)).status, 201);
  assert.equal((await hr.web.patch(`/api/employees/${hr.id}`, { weekly_minutes: 1 })).status, 403, 'planned time influences the pay');
  assert.equal((await lead.web.get(`/api/employees/${max.id}/salary`)).status, 404);
  const own = (await max.web.get(`/api/employees/${max.id}/salary`)).data;
  assert.deepEqual([own.salaries[0].amount, own.can_change], [300_000, false]);
  assert.equal((await max.web.get(`/api/employees/${lead.id}/salary`)).status, 404);
  assert.equal(JSON.stringify((await lead.web.get(`/api/employees/${max.id}`)).data).includes('300000'), false);
  for (const path of ['/api/payroll/runs', '/api/components', '/api/payroll/runs/1', '/api/payroll/runs/1/csv']) {
    assert.equal((await lead.web.get(path)).status, 403, path);
  }
});

test('a payroll from draft to approval', async (t) => {
  const pension = (await hr.web.post('/api/components', { name: 'Pension', kind: 'deduction', calc: 'percent_gross', value: 1_000 })).data.id;
  assert.equal((await hr.web.post('/api/components', { name: 'pension', kind: 'deduction', calc: 'fixed', value: 1 })).status, 400);
  assert.equal((await hr.web.post('/api/components', { name: 'X', kind: 'earning', calc: 'percent_gross', value: 1 })).status, 400);
  assert.equal((await hr.web.post(`/api/employees/${max.id}/components`, { component_id: pension, assigned: true })).status, 200);
  await hr.web.post('/api/leave/requests', { employee_id: max.id, type_id: types['Unpaid leave'], start_date: '2026-02-05', end_date: '2026-02-06' });
  const id = (await hr.web.post('/api/payroll/runs', { month: '2026-02' })).data.id;
  assert.equal((await hr.web.post('/api/payroll/runs', { month: '2026-02' })).status, 409);
  assert.equal((await hr.web.post('/api/payroll/runs', { month: '2026-03' })).status, 400);

  let run = await read(id);
  assert.deepEqual([slipOf(run, max).gross, slipOf(run, max).net], [270_000, 243_000]);
  assert.ok(run.without_salary.some((row) => row.id === lead.id && row.name === 'Lea Muster'));

  await t.test('drafts are invisible to employees', async () => {
    assert.equal((await max.web.get('/api/payslips')).data.payslips.length, 0);
    assert.equal((await max.web.get(`/api/payslips/${slipOf(run, max).id}`)).status, 404);
  });

  await t.test('single lines survive a new calculation', async () => {
    const extra = (web, person, more = {}) => web.post(`/api/payroll/runs/${id}/extras`, { employee_id: person.id, label: 'Bonus', kind: 'earning', amount: 10_000, ...more });
    assert.equal((await extra(hr.web, hr)).status, 403, 'not for oneself');
    assert.equal((await extra(hr.web, lead)).status, 404, 'no payslip');
    assert.equal((await extra(hr.web, max, { amount: -5 })).status, 400);
    assert.equal((await extra(hr.web, max)).status, 201);
    await hr.web.post(`/api/payroll/runs/${id}/calculate`);
    run = await read(id);
    assert.equal(slipOf(run, max).gross, 280_000);
  });

  await t.test('approval waits for the end of the month and for a look at changed figures', async () => {
    assert.equal((await hr.web.post(`/api/payroll/runs/${id}/approve`)).status, 409);
    app.travel('2026-03-02T09:00:00Z');
    await hr.web.post(`/api/payroll/runs/${id}/calculate`);
    await salary(hr.web, max.id, 310_000);
    const first = (await hr.web.post(`/api/payroll/runs/${id}/approve`)).data;
    assert.equal(first.approved, false);
    assert.match(first.message, /have changed/);
    const both = await Promise.all([1, 2].map(() => hr.web.post(`/api/payroll/runs/${id}/approve`)));
    assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 409]);
    run = await read(id);
    assert.equal(run.status, 'approved');
  });

  await t.test('an approved month is locked for good', async () => {
    const refused = {
      calculate: hr.web.post(`/api/payroll/runs/${id}/calculate`), remove: hr.web.del(`/api/payroll/runs/${id}`),
      extra: hr.web.post(`/api/payroll/runs/${id}/extras`, { employee_id: max.id, label: 'x', kind: 'earning', amount: 1 }),
      salary: salary(hr.web, max.id, 1, { valid_from: '2026-02-10' }), old: salary(hr.web, max.id, 1, { valid_from: '2023-01-01' }),
      leave: hr.web.post('/api/leave/requests', { employee_id: max.id, type_id: types['Unpaid leave'], start_date: '2026-02-10', end_date: '2026-02-10' }),
      time: hr.web.post('/api/attendance/corrections', { employee_id: max.id, work_date: '2026-02-10', check_in: '08:00', check_out: '16:00', reason: 'x' }),
      hire: hr.web.patch(`/api/employees/${max.id}`, { hire_date: '2026-02-10' }),
      last: hr.web.patch(`/api/employees/${max.id}`, { last_day: '2026-02-20' }),
      hours: hr.web.patch(`/api/employees/${max.id}`, { weekly_minutes: 1200, weekly_from: '2026-02-15' }),
    };
    for (const [name, reply] of Object.entries(refused)) assert.equal((await reply).status, 409, name);
    const leave = app.db.value("SELECT id FROM leave_requests WHERE employee_id = ?", max.id);
    assert.equal((await hr.web.post(`/api/leave/requests/${leave}/cancel`)).status, 409);
    assert.equal((await hr.web.patch(`/api/employees/${max.id}`, { last_day: '2026-02-28' })).status, 200, 'the month itself stays the same');
    assert.equal((await hr.web.patch(`/api/employees/${max.id}`, { last_day: null })).status, 200);
    assert.equal((await salary(hr.web, max.id, 320_000, { valid_from: '2026-03-01' })).status, 201);
    assert.equal(slipOf(await read(id), max).net, 260_100, '3,100 - 310 + 100 = 2,890; minus 10 %');
  });

  await t.test('employees see only their own approved payslips', async () => {
    const slip = slipOf(run, max).id;
    const { data } = await max.web.get(`/api/payslips/${slip}`);
    assert.equal(data.name, 'Max Muster');
    assert.equal(data.lines.reduce((sum, row) => sum + (row.kind === 'earning' ? row.amount : -row.amount), 0), data.net);
    assert.match(data.notice, /does not check statutory rules/);
    assert.equal((await max.web.get('/api/payslips')).data.payslips.length, 1);
    assert.equal((await lead.web.get(`/api/payslips/${slip}`)).status, 404);
    assert.equal((await max.web.get(`/api/payslips/${slipOf(run, hr).id}`)).status, 404);
    assert.match((await max.web.get('/api/notifications')).data.notifications[0].text, /payslip for February 2026/);
  });

  await t.test('the export contains the same figures', async () => {
    const { text, headers } = await hr.web.get(`/api/payroll/runs/${id}/csv`);
    assert.match(headers.get('content-disposition'), /payroll-2026-02\.csv/);
    assert.match(text, /Max Muster.*2890.*289.*2601.*EUR/);
  });
});

test('deductions above the earnings and running times block the approval', async () => {
  const kim = await app.addPerson('Kim', { hire_date: '2026-03-01' });
  await salary(hr.web, kim.id, 10_000, { valid_from: '2026-03-01' });
  const id = (await hr.web.post('/api/payroll/runs', { month: '2026-03' })).data.id;
  const extra = (await hr.web.post(`/api/payroll/runs/${id}/extras`, { employee_id: kim.id, label: 'Advance', kind: 'deduction', amount: 20_000 })).data.id;
  app.travel('2026-04-01T09:00:00Z');
  await hr.web.post(`/api/payroll/runs/${id}/calculate`);
  const blocked = await hr.web.post(`/api/payroll/runs/${id}/approve`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error.message, /1 person/);
  assert.equal((await hr.web.patch('/api/settings', { working_days: [1, 2, 3, 4] })).status, 403, 'only the administrator');
  assert.equal((await admin.patch('/api/settings', { working_days: [1, 2, 3, 4] })).status, 409);
  await hr.web.del(`/api/payroll/extras/${extra}`);
  assert.equal((await hr.web.post(`/api/payroll/runs/${id}/approve`)).data.approved, true);
});

test('a change of the weekly time keeps older months', async () => {
  const pia = await app.addPerson('Pia');
  app.travel('2026-04-15T09:00:00Z');
  assert.equal((await hr.web.patch(`/api/employees/${pia.id}`, { weekly_minutes: 1200 })).status, 200);
  const day = async (date) => (await pia.web.get(`/api/attendance/month?month=${date.slice(0, 7)}`)).data.days[Number(date.slice(8)) - 1].planned;
  assert.deepEqual([await day('2026-03-10'), await day('2026-04-14'), await day('2026-04-15')], [480, 480, 240]);
});

test('HR cannot raise the own pay by a detour', async () => {
  const id = (await hr.web.post('/api/components', { name: 'Fahrgeld Ö', kind: 'earning', calc: 'fixed', value: 5_000 })).data.id;
  assert.equal((await hr.web.post('/api/components', { name: 'FAHRGELD ö', kind: 'earning', calc: 'fixed', value: 1 })).status, 400, 'the same name');
  assert.equal((await hr.web.patch(`/api/components/${id}`, { value: 6_000 })).status, 200, 'not assigned to HR');
  await admin.post(`/api/employees/${hr.id}/components`, { component_id: id, assigned: true });
  for (const change of [{ value: 90_000 }, { calc: 'overtime_hour' }, { prorate: true }, { active: false }]) assert.equal((await hr.web.patch(`/api/components/${id}`, change)).status, 403, JSON.stringify(change));
  assert.equal((await hr.web.patch(`/api/components/${id}`, { name: 'Travel to work', value: 6_000 })).status, 200, 'the figures stay the same');
  assert.equal((await admin.patch(`/api/components/${id}`, { value: 7_000 })).status, 200);
  await admin.post(`/api/employees/${hr.id}/components`, { component_id: id, assigned: true, value: 7_000 });
  assert.equal((await hr.web.patch(`/api/components/${id}`, { value: 8_000 })).status, 200, 'the own value is an individual one');
  const changes = app.db.all("SELECT changes FROM audit_log WHERE entity = 'pay_component' AND action = 'change'").map((row) => JSON.parse(row.changes));
  assert.deepEqual(changes.at(-1).value, ['EUR 70.00', 'EUR 80.00']);

  assert.equal((await hr.web.patch(`/api/employees/${hr.id}`, { hire_date: '2020-01-01' })).status, 403);
  assert.equal((await hr.web.patch(`/api/employees/${hr.id}`, { last_day: '2030-01-01' })).status, 403);
  const own = app.db.get('SELECT number, first_name, last_name FROM employees WHERE id = ?', hr.id);
  await hr.web.post('/api/import?commit=1', Buffer.from(`number,first_name,last_name,hire_date\n${own.number},${own.first_name},${own.last_name},2020-01-01\n`), { 'content-type': 'text/csv' });
  assert.equal(app.db.value('SELECT hire_date FROM employees WHERE id = ?', hr.id), '2024-01-01', 'nor by a table');
});

test('a changed bank account is reported to the person', async () => {
  const ben = await app.addPerson('Ben');
  await hr.web.patch(`/api/employees/${ben.id}`, { bank_account: 'DE02 1203 0000 0000 2020 51' });
  const [notice] = (await ben.web.get('/api/notifications')).data.notifications;
  assert.match(notice.text, /Hanna Muster has changed your bank account/);
  assert.equal(notice.text.includes('2020'), false);
});

test('a salary entered after the approval of the month leads to a hint once', async () => {
  const uli = await app.addPerson('Uli', { hire_date: '2026-03-02' });
  await salary(hr.web, uli.id, 200_000, { valid_from: '2026-03-02' });
  const hint = async (month, at) => {
    app.travel(at);
    const id = (await hr.web.post('/api/payroll/runs', { month })).data.id;
    const slips = (await read(id)).payslips;
    const texts = slips.flatMap((slip) => slip.warnings.filter((row) => /no payslip for/.test(row.text)).map((row) => `${slip.name}: ${row.text}`));
    app.db.run("UPDATE payslips SET warnings = '[]' WHERE run_id = ?", id);
    app.db.run("UPDATE payroll_runs SET status = 'approved', approved_at = 0 WHERE id = ?", id);
    return texts;
  };
  const first = await hint('2026-04', '2026-05-02T09:00:00Z');
  assert.equal(first.length, 1);
  assert.match(first[0], /^Uli Muster: There is no payslip for March 2026/);
  assert.deepEqual(await hint('2026-05', '2026-06-02T09:00:00Z'), []);
});
