import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { HOUR, MINUTE } from '../helpers/app.js';
import { company } from '../helpers/company.js';

let app;
let hr;
let lead;
before(async () => {
  ({ app } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
});
after(() => app.done());
// Monday, 2 March 2026, 10:00 in Berlin
beforeEach(() => app.travel('2026-03-02T09:00:00Z'));

const worker = (name) => app.addPerson(name, { manager_id: lead.id });
const checkIn = async (web) => (await web.post('/api/attendance/check-in')).data;
const checkOut = async (web) => (await web.post('/api/attendance/check-out')).data;
const month = async (web, query = 'month=2026-03') => (await web.get(`/api/attendance/month?${query}`)).data;
const correct = (web, body) => web.post('/api/attendance/corrections', { work_date: '2026-02-27', check_in: '08:00', check_out: '16:30', reason: 'Forgot', ...body });

test('checking in twice books once, also at the same time', async () => {
  const { web, id } = await worker('Max');
  const both = await Promise.all([checkIn(web), checkIn(web)]);
  assert.deepEqual(both.map((reply) => reply.booked).sort(), [false, true]);
  assert.equal(both.find((reply) => !reply.booked).since, '10:00');
  assert.equal(app.db.value('SELECT count(*) FROM attendance WHERE employee_id = ?', id), 1);
  app.clock.advance(4 * HOUR);
  assert.equal((await checkOut(web)).minutes, 240);
  assert.equal((await checkOut(web)).booked, false);
  app.clock.advance(30 * MINUTE);
  await checkIn(web);
  app.clock.advance(2 * HOUR);
  assert.equal((await checkOut(web)).total, 360, 'several stays of a day are added');
});

test('a night shift belongs to the day of the check-in', async () => {
  const { web } = await worker('Nils');
  app.travel('2026-03-03T21:00:00Z');
  await checkIn(web);
  app.travel('2026-03-04T05:00:00Z');
  const out = await checkOut(web);
  assert.deepEqual([out.minutes, out.date], [480, '2026-03-03']);
  const sheet = await month(web);
  assert.equal(sheet.days[2].worked, 480);
  assert.equal(sheet.days[3].worked, 0);
});

test('a forgotten check-out is recognised after 16 hours and needs a correction', async () => {
  const { web, id } = await worker('Fritz');
  await checkIn(web);
  app.travel(app.clock.now() + 16 * HOUR + MINUTE);
  const out = await checkOut(web);
  assert.deepEqual([out.booked, out.forgotten], [false, '2026-03-02']);
  assert.equal((await checkIn(web)).booked, true);
  const entry = (await month(web)).days[1].entries[0];
  assert.equal(entry.state, 'forgotten');
  const { id: correction } = (await correct(web, { attendance_id: entry.id, work_date: '2026-03-02', check_in: '10:00', check_out: '17:00' })).data;
  assert.equal((await month(web)).days[1].worked, 0, 'counts only after the decision');
  assert.equal((await correct(web, { attendance_id: entry.id, work_date: '2026-03-02', check_in: '10:00', check_out: '18:00' })).status, 409);
  assert.equal((await web.post(`/api/approvals/A${correction}`, { approve: true })).status, 403);
  assert.equal((await lead.web.post(`/api/approvals/A${correction}`, { approve: true })).status, 200);
  assert.equal((await lead.web.post(`/api/approvals/A${correction}`, { approve: true })).status, 409);
  const day = (await month(web)).days[1];
  assert.deepEqual([day.worked, day.entries.length], [420, 1]);
  assert.equal(app.db.value('SELECT count(*) FROM attendance WHERE employee_id = ?', id), 2);
});

test('corrections must be plausible, free and concern the own entries', async () => {
  const { web } = await worker('Karl');
  const other = await worker('Olga');
  await checkIn(other.web);
  const foreign = app.db.value('SELECT id FROM attendance WHERE employee_id = ?', other.id);
  assert.equal((await correct(web, { attendance_id: foreign })).status, 404);
  assert.equal((await correct(web, { work_date: '2026-03-02', check_in: '08:00', check_out: '23:00' })).status, 400, 'future');
  assert.equal((await correct(web, { check_in: '08:00', check_out: '07:00' })).status, 400, '23 hours');
  assert.equal((await correct(web, { check_in: '08:00', check_out: '08:00' })).status, 400);
  assert.equal((await correct(web, { work_date: '2023-12-29' })).status, 409, 'before the employment');
  assert.equal((await correct(web, { employee_id: other.id })).status, 403);
  const first = (await correct(web, {})).data.id;
  const second = (await correct(web, { check_in: '12:00', check_out: '18:00' })).data.id;
  assert.equal((await lead.web.post(`/api/approvals/A${first}`, { approve: true })).status, 200);
  const clash = await lead.web.post(`/api/approvals/A${second}`, { approve: true });
  assert.equal(clash.status, 409, 'two overlapping requests cannot both be approved');
  assert.match(clash.data.error.message, /27 Feb 2026 from 08:00 to 16:30/);
  assert.equal((await lead.web.post(`/api/approvals/A${second}`, { approve: false, note: 'Double' })).status, 200);
});

test('HR corrects others directly, but not the own times', async () => {
  const { web, id } = await worker('Lars');
  await correct(hr.web, { employee_id: id });
  assert.equal((await month(web, 'month=2026-02')).days[26].worked, 510);
  const entry = app.db.value('SELECT id FROM attendance WHERE employee_id = ?', id);
  assert.equal((await web.del(`/api/attendance/${entry}`)).status, 403);
  assert.equal((await hr.web.del(`/api/attendance/${entry}`)).status, 200);
  await correct(hr.web, {});
  assert.equal(app.db.value("SELECT status FROM attendance_corrections WHERE employee_id = ?", hr.id), 'pending');
});

test('the timesheet explains every day', async () => {
  const { web, id } = await worker('Tom');
  const types = Object.fromEntries((await web.get('/api/leave/types')).data.types.map((type) => [type.name, type.id]));
  await hr.web.post('/api/holidays', { holidays: [{ date: '2026-03-10', name: 'Spring Day' }] });
  await hr.web.post('/api/leave/requests', { employee_id: id, type_id: types['Annual leave'], start_date: '2026-03-11', end_date: '2026-03-11', start_part: 'pm' });
  app.travel('2026-03-12T12:00:00Z');
  const sheet = await month(web);
  const day = (date) => sheet.days.find((entry) => entry.date === date);
  assert.equal(sheet.daily_minutes, 480);
  assert.deepEqual([day('2026-03-09').planned, day('2026-03-09').missing], [480, true]);
  assert.deepEqual([day('2026-03-10').planned, day('2026-03-10').holiday], [0, 'Spring Day']);
  assert.deepEqual([day('2026-03-11').planned, day('2026-03-11').leave[0].type], [240, 'Annual leave']);
  assert.equal(day('2026-03-14').planned, 0);
  assert.equal(day('2026-03-13').missing, false, 'the future is not missing');
  assert.equal(sheet.totals.planned, 21 * 480 + 240 - 480 + 240 - 240);
});

test('times are visible to the person, the line above and HR only', async () => {
  const tina = await worker('Tina');
  const stranger = await app.addPerson('Sven');
  assert.equal((await stranger.web.get(`/api/attendance/month?employee_id=${tina.id}`)).status, 404);
  assert.equal((await tina.web.get(`/api/attendance/month?employee_id=${lead.id}`)).status, 404);
  assert.equal((await lead.web.get(`/api/attendance/month?employee_id=${tina.id}`)).status, 200);
  await checkIn(tina.web);
  const seen = (await lead.web.get('/api/attendance/today')).data.people;
  assert.equal(seen.find((row) => row.employee_id === tina.id).since, '10:00');
  assert.equal((await stranger.web.get('/api/attendance/today')).data.people.length, 0);
});

test('days before the introduction of Peoplenest are not missing', async () => {
  const { company } = await import('../helpers/company.js');
  const other = await company({ now: '2026-03-16T09:00:00Z' });
  try {
    other.app.travel('2026-03-19T09:00:00Z');
    const month = async () => (await other.admin.get('/api/attendance/month?month=2026-03')).data.totals;
    assert.deepEqual([(await month()).missing, (await month()).planned_until_today], [3, 3 * 480], 'Monday to Wednesday of the first week');
    // Earlier times that are entered later count from their first day.
    other.app.db.insert('attendance', { employee_id: other.app.adminId, work_date: '2026-03-12', check_in: Date.parse('2026-03-12T07:00:00Z'), check_out: Date.parse('2026-03-12T15:00:00Z'), source: 'web' });
    assert.equal((await month()).planned_until_today, 5 * 480);
  } finally {
    await other.app.done();
  }
});

test('a correction cannot move an entry out of a month with an approved payroll', async () => {
  const nele = await worker('Nele');
  const entry = app.db.insert('attendance', { employee_id: nele.id, work_date: '2026-01-30', check_in: Date.parse('2026-01-30T07:00:00Z'), check_out: Date.parse('2026-01-30T15:00:00Z'), source: 'web' });
  const { id } = (await correct(nele.web, { attendance_id: entry, work_date: '2026-02-02' })).data;
  const run = app.db.insert('payroll_runs', { month: '2026-01', status: 'approved', calculated_at: 0 });
  app.db.insert('payslips', { run_id: run, employee_id: nele.id, gross: 0, deductions: 0, net: 0, warnings: '[]', details: '{}' });
  assert.equal((await lead.web.post(`/api/approvals/A${id}`, { approve: true })).status, 409);
  assert.equal(app.db.value('SELECT work_date FROM attendance WHERE id = ?', entry), '2026-01-30');
  assert.equal((await lead.web.post(`/api/approvals/A${id}`, { approve: false, note: 'Too late' })).status, 200);
});
