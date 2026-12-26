import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { parseCsv } from '../../src/core/csv.js';
import { company } from '../helpers/company.js';

let app;
let admin;
let hr;
let max;
before(async () => {
  ({ app, admin } = await company({ now: '2026-03-31T09:00:00Z' }));
  hr = await app.addPerson('Hanna', { role: 'hr' });
  const yard = app.db.insert('departments', { name: '=Yard' });
  max = await app.addPerson('Max', { department_id: yard, hire_date: '2026-02-01' });
  await app.addPerson('Gone', { department_id: yard, last_day: '2026-01-31', account: false, employment_type: 'part_time' });
  await app.addPerson('Future', { department_id: yard, hire_date: '2026-05-01', account: false });
});
after(() => app.done());

const report = async (name, period) => (await hr.web.get(`/api/reports/${name}?period=${period}`)).data;
/** The CSV must show the same figures as the page. */
async function sameInCsv(name, period, convert) {
  const page = await report(name, period);
  const reply = await hr.web.get(`/api/reports/${name}/csv?period=${period}`);
  const rows = parseCsv(reply.text).slice(1);
  assert.equal(rows.length, page.rows.length + 1);
  for (const [index, row] of [...page.rows, page.totals].entries()) {
    for (const [at, column] of page.columns.entries()) {
      if (column.kind === 'text' || row[column.key] === null) continue;
      assert.equal(Number(rows[index][at]), convert(row[column.key], column.kind), `${name} ${column.key}`);
    }
  }
  return page;
}
const convert = (value, kind) => ({ days: value / 2, minutes: Math.round((value / 60) * 100) / 100, money: value / 100 }[kind] ?? value);

test('only HR and administrators open reports', async () => {
  assert.equal((await max.web.get('/api/reports')).status, 403);
  assert.equal((await max.web.get('/api/reports/payroll')).status, 403);
  assert.equal((await max.web.get('/api/reports/payroll/csv')).status, 403);
  assert.equal((await admin.get('/api/reports')).data.reports.length, 5);
  for (const path of ['constructor', 'x', '__proto__']) assert.equal((await hr.web.get(`/api/reports/${path}`)).status, 404, path);
  assert.equal((await hr.web.get('/api/reports/payroll?period=abc')).status, 400);
  assert.equal((await hr.web.get('/api/reports/attendance?period=2026')).status, 400);
});

test('headcount', async () => {
  const page = await sameInCsv('headcount', 2026, convert);
  const yard = page.rows.find((row) => row.department === '=Yard');
  assert.deepEqual(yard, { department: '=Yard', people: 1, full_time: 1, part_time: 0, other: 0, joined: 1, left: 1 });
  assert.equal(page.totals.people, 3);
  assert.deepEqual(page.series.points.map((point) => point.value), [3, 3, 3]);
  const csv = (await hr.web.get('/api/reports/headcount/csv?period=2026')).text;
  assert.ok(csv.includes("'=Yard"), 'a spreadsheet must not run the name as a formula');
});

test('leave, attendance, payroll and expenses add up', async () => {
  const types = Object.fromEntries((await hr.web.get('/api/leave/types')).data.types.map((type) => [type.name, type.id]));
  await hr.web.post('/api/leave/requests', { employee_id: max.id, type_id: types['Annual leave'], start_date: '2026-02-02', end_date: '2026-02-03' });
  await hr.web.post('/api/leave/requests', { employee_id: max.id, type_id: types['Sick leave'], start_date: '2026-02-04', end_date: '2026-02-04', start_part: 'am' });
  await hr.web.post('/api/attendance/corrections', { employee_id: max.id, work_date: '2026-02-05', check_in: '08:00', check_out: '16:20', reason: 'x' });
  await hr.web.post(`/api/employees/${max.id}/salary`, { basis: 'monthly', amount: 300_050, valid_from: '2026-02-01' });
  const run = (await hr.web.post('/api/payroll/runs', { month: '2026-02' })).data.id;
  assert.equal((await report('payroll', 2026)).rows.length, 0, 'drafts do not count');
  await hr.web.post(`/api/payroll/runs/${run}/approve`);
  for (const amount of [1_050, 2_001]) await max.web.post('/api/expenses', { spent_on: '2026-03-01', category: 'meals', description: 'Lunch', amount });

  const leave = await sameInCsv('leave', 2026, convert);
  const annual = leave.rows.find((row) => row.person === 'Max Muster' && row.type === 'Annual leave');
  assert.deepEqual([annual.entitled, annual.approved, annual.remaining], [37, 4, 33]);
  assert.equal(leave.rows.find((row) => row.type === 'Sick leave').approved, 1);
  const attendance = await sameInCsv('attendance', '2026-02', convert);
  assert.equal(attendance.rows.find((row) => row.person === 'Max Muster').worked, 500);
  const payroll = await sameInCsv('payroll', 2026, convert);
  assert.equal(payroll.totals.gross, 300_050);
  const expenses = await sameInCsv('expenses', 2026, convert);
  assert.deepEqual([expenses.rows[0].category, expenses.totals.pending, expenses.totals.entries], ['Meals', 3_051, 2]);
});
