import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let admin;
let hr;
let lead;
let types;
before(async () => {
  ({ app, admin } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  types = Object.fromEntries((await admin.get('/api/leave/types')).data.types.map((type) => [type.name, type.id]));
});
after(() => app.done());

const worker = (name, values = {}) => app.addPerson(name, { manager_id: lead.id, ...values });
const ask = (web, start, end = start, more = {}) => web.post('/api/leave/requests', { type_id: types['Annual leave'], start_date: start, end_date: end, ...more });
const annual = async (web, year = 2026) => (await web.get(`/api/leave/balances?year=${year}`)).data.balances[0];
const decide = (web, id, approve, note) => web.post(`/api/approvals/L${id}`, { approve, note });

test('a request is counted, reserved, decided once and announced', async () => {
  const max = await worker('Max');
  assert.equal((await annual(max.web)).remaining, 40);
  const { id } = (await ask(max.web, '2026-03-05', '2026-03-09', { start_part: 'pm' })).data;
  assert.deepEqual([(await annual(max.web)).pending, (await annual(max.web)).remaining], [5, 35]);
  const [entry] = (await lead.web.get('/api/approvals')).data.approvals;
  assert.equal(entry.ref, `L${id}`);
  assert.match(entry.detail, /5-9 Mar 2026, first day afternoon only, 2.5 days/);
  assert.match((await lead.web.get('/api/notifications')).data.notifications[0].text, new RegExp(`Max Muster asks for leave \\(L${id}\\)`));

  assert.equal((await decide(lead.web, id, false)).status, 400, 'a rejection needs a reason');
  const both = await Promise.all([decide(lead.web, id, true), decide(hr.web, id, false, 'No')]);
  assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 409]);
  const status = app.db.value('SELECT status FROM leave_requests WHERE id = ?', id);
  assert.equal(status, both[0].status === 200 ? 'approved' : 'rejected');
  assert.equal((await max.web.get('/api/notifications')).data.unread, 1);
});

test('only entitled people see and decide a request', async () => {
  const ute = await worker('Ute');
  const stranger = await app.addPerson('Sven');
  const { id } = (await ask(ute.web, '2026-04-01')).data;
  assert.equal((await decide(ute.web, id, true)).status, 403);
  assert.equal((await decide(stranger.web, id, true)).status, 404);
  assert.equal((await stranger.web.post(`/api/leave/requests/${id}/cancel`)).status, 404);
  assert.equal((await stranger.web.get(`/api/leave/requests?employee_id=${ute.id}`)).status, 404);
  assert.equal((await stranger.web.get(`/api/leave/balances?employee_id=${ute.id}`)).status, 404);
  assert.equal((await ute.web.get(`/api/leave/balances?employee_id=${lead.id}`)).status, 404);
  assert.equal((await stranger.web.get('/api/approvals')).data.approvals.length, 0);
  assert.equal((await stranger.web.post('/api/leave/requests', { type_id: 1, start_date: '2026-04-01', end_date: '2026-04-01', employee_id: ute.id })).status, 403);
  for (const ref of ['L0', 'X1', 'L99999', 'L1;', 'l1']) assert.equal((await lead.web.post(`/api/approvals/${ref}`, { approve: true })).status, 404, ref);
});

test('HR cannot approve the own leave, the only administrator can and it is noted', async () => {
  const { id } = (await ask(hr.web, '2026-05-04')).data;
  assert.equal((await decide(hr.web, id, true)).status, 403);
  assert.equal((await decide(admin, id, true)).status, 200);
  const own = (await ask(admin, '2026-05-05')).data.id;
  assert.equal((await decide(admin, own, true)).status, 403, 'HR could decide');
  app.db.run('UPDATE users SET active = 0 WHERE id = ?', hr.userId);
  assert.equal((await decide(admin, own, true)).status, 200);
  app.db.run('UPDATE users SET active = 1 WHERE id = ?', hr.userId);
  assert.equal(app.db.value("SELECT count(*) FROM audit_log WHERE action = 'self-approved'"), 1);
});

test('overlaps, days off, wrong dates and missing balance are refused with an explanation', async () => {
  const ole = await worker('Ole', { hire_date: '2026-01-12' });
  const refused = async (reply, pattern) => {
    const { status, data } = await reply;
    assert.ok(status === 400 || status === 409, JSON.stringify(data));
    assert.match(data.error.message + JSON.stringify(data.error.fields ?? {}), pattern);
  };
  assert.equal((await ask(ole.web, '2026-06-01', '2026-06-01', { start_part: 'am' })).status, 201);
  assert.equal((await ask(ole.web, '2026-06-01', '2026-06-01', { start_part: 'pm' })).status, 201, 'the other half of the same day');
  await refused(ask(ole.web, '2026-05-29', '2026-06-02'), /already leave.*1 Jun 2026/);
  await refused(ask(ole.web, '2026-06-06', '2026-06-07'), /no working day/);
  await refused(ask(ole.web, '2026-06-10', '2026-06-09'), /end must not be before/);
  await refused(ask(ole.web, '2026-06-10', '2026-06-12', { start_part: 'am' }), /afternoon/);
  await refused(ask(ole.web, '2026-01-09'), /employment begins on 12 Jan/);
  await refused(ask(ole.web, '2028-01-03'), /until 31 Dec 2027/);
  await refused(ask(ole.web, '2026-07-01', '2026-07-31'), /19 days available, 23 days needed/);
  await refused(ask(ole.web, '2026-06-10', '2026-06-10', { status: 'approved' }), /not known/);
});

test('carry over respects the limit and later plans protect it', async () => {
  const ina = await worker('Ina');
  assert.equal((await annual(ina.web, 2027)).carried, 10, 'at most 5 days');
  // 25 days in 2027 are possible only with the carried 5 days
  assert.equal((await ask(ina.web, '2027-03-01', '2027-04-02')).status, 201);
  assert.equal((await annual(ina.web, 2027)).remaining, 0);
  assert.equal((await ask(ina.web, '2026-07-06', '2026-07-24')).status, 201, '15 days leave the 5 carried ones untouched');
  const reply = await ask(ina.web, '2026-08-03');
  assert.equal(reply.status, 409);
  assert.match(reply.data.error.message, /2027 relies on days carried over/);
  assert.equal(app.db.value('SELECT count(*) FROM leave_requests WHERE employee_id = ?', ina.id), 2, 'nothing was saved');
});

test('a request across the year end charges both years', async () => {
  const jan = await worker('Jan');
  await hr.web.post('/api/holidays', { holidays: [{ date: '2027-01-01', name: 'New Year' }] });
  await ask(jan.web, '2026-12-30', '2027-01-05');
  assert.equal((await annual(jan.web, 2026)).pending, 4);
  assert.equal((await annual(jan.web, 2027)).pending, 4);
});

test('a later holiday recalculates requests and returns the day', async () => {
  const kai = await worker('Kai');
  const { id } = (await ask(kai.web, '2026-09-07', '2026-09-08')).data;
  const single = (await ask(kai.web, '2026-09-10')).data.id;
  assert.equal((await kai.web.post('/api/holidays', { holidays: [{ date: '2026-09-08', name: 'x' }] })).status, 403);
  assert.equal((await hr.web.post('/api/holidays', { holidays: [{ date: '2026-09-08', name: 'Fair' }, { date: '2026-09-10', name: 'Fair 2' }] })).status, 200);
  assert.equal(app.db.value('SELECT half_days FROM leave_requests WHERE id = ?', id), 2);
  assert.equal(app.db.value('SELECT status FROM leave_requests WHERE id = ?', single), 'cancelled');
  assert.equal((await annual(kai.web)).remaining, 38);
  const holiday = app.db.value("SELECT id FROM holidays WHERE date = '2026-09-08'");
  await hr.web.del(`/api/holidays/${holiday}`);
  assert.equal((await annual(kai.web)).remaining, 36);
});

test('cancelling returns the days, but started leave needs the manager', async () => {
  const lia = await worker('Lia');
  const future = (await ask(lia.web, '2026-10-05', '2026-10-09')).data.id;
  await decide(lead.web, future, true);
  assert.equal((await lia.web.post(`/api/leave/requests/${future}/cancel`)).status, 200);
  assert.equal((await annual(lia.web)).remaining, 40);
  assert.equal((await lia.web.post(`/api/leave/requests/${future}/cancel`)).status, 409);
  const past = (await ask(lia.web, '2026-02-26')).data.id;
  await decide(lead.web, past, true);
  assert.equal((await lia.web.post(`/api/leave/requests/${past}/cancel`)).status, 403);
  assert.equal((await lead.web.post(`/api/leave/requests/${past}/cancel`)).status, 200);
});

test('HR enters leave for others and corrects balances with a reason, but not the own one', async () => {
  const mia = await worker('Mia');
  const { id } = (await hr.web.post('/api/leave/requests', { employee_id: mia.id, type_id: types['Sick leave'], start_date: '2026-02-02', end_date: '2026-02-03' })).data;
  assert.equal(app.db.value('SELECT status FROM leave_requests WHERE id = ?', id), 'approved');
  const adjust = (web, person, body) => web.post(`/api/employees/${person}/leave-adjustments`, { type_id: types['Annual leave'], year: 2026, half_days: 6, reason: 'From the old system', ...body });
  assert.equal((await adjust(lead.web, mia.id)).status, 403);
  assert.equal((await adjust(hr.web, hr.id)).status, 403);
  assert.equal((await adjust(hr.web, mia.id, { reason: '' })).status, 400);
  assert.equal((await adjust(hr.web, mia.id)).status, 201);
  assert.equal((await annual(mia.web)).remaining, 46);
});

test('changing the entitlement keeps past years', async () => {
  const id = types['Annual leave'];
  const noa = await worker('Noa');
  app.settings.set({ leave_first_year: 2024 });
  await hr.web.patch(`/api/leave/types/${id}`, { entitlement: 50 });
  assert.equal((await annual(noa.web, 2025)).entitled, 40);
  assert.equal((await annual(noa.web, 2026)).entitled, 50);
  assert.equal((await hr.web.patch(`/api/leave/types/${types['Sick leave']}`, { paid: false })).status, 409);
  await hr.web.patch(`/api/leave/types/${id}`, { entitlement: 40 });
  app.settings.set({ leave_first_year: 2026 });
});

test('the calendar hides the kind of leave from colleagues', async () => {
  const department = (await hr.web.post('/api/departments', { name: 'Yard' })).data.id;
  const one = await worker('One', { department_id: department });
  const two = await app.addPerson('Two', { department_id: department });
  const far = await app.addPerson('Far');
  const { id } = (await ask(one.web, '2026-11-02', '2026-11-03', { type_id: types['Sick leave'], note: 'Operation' })).data;
  const see = async (web) => (await web.get('/api/leave/calendar?month=2026-11')).data.entries.filter((entry) => entry.employee_id === one.id);
  assert.equal((await see(two.web)).length, 0, 'undecided requests are not shown to colleagues');
  await decide(lead.web, id, true);
  assert.deepEqual((await see(two.web)).map((entry) => entry.type), [null]);
  assert.equal(JSON.stringify(await see(two.web)).includes('Operation'), false);
  assert.equal((await see(far.web)).length, 0);
  assert.equal((await see(lead.web))[0].type, 'Sick leave');
  assert.equal((await see(hr.web))[0].type, 'Sick leave');
});

test('an earlier last day shortens or cancels later leave', async () => {
  const rob = await worker('Rob');
  const cut = (await ask(rob.web, '2026-06-24', '2026-07-03')).data.id;
  const gone = (await ask(rob.web, '2026-08-03')).data.id;
  await hr.web.patch(`/api/employees/${rob.id}`, { last_day: '2026-06-30' });
  assert.deepEqual({ ...app.db.get('SELECT end_date, half_days, status FROM leave_requests WHERE id = ?', cut) }, { end_date: '2026-06-30', half_days: 10, status: 'pending' });
  assert.equal(app.db.value('SELECT status FROM leave_requests WHERE id = ?', gone), 'cancelled');
  const texts = (await rob.web.get('/api/notifications')).data.notifications.map((row) => row.text);
  assert.ok(texts.some((text) => /Your leave is now 24-30 Jun 2026, 5 days/.test(text)) && texts.some((text) => /3 Aug 2026 is outside of the employment/.test(text)), texts.join('\n'));
});

test('a new limit for carried days keeps the present balance', async () => {
  const id = types['Annual leave'];
  const vera = await worker('Vera');
  app.settings.set({ leave_first_year: 2025 });
  const before = await annual(vera.web, 2026);
  assert.equal(before.carried, 10);
  await hr.web.patch(`/api/leave/types/${id}`, { carry_max: 2 });
  assert.deepEqual(await annual(vera.web, 2026), before);
  assert.equal((await annual(vera.web, 2027)).carried, 2);
  await hr.web.patch(`/api/leave/types/${id}`, { carry_max: 10 });
  assert.equal((await annual(vera.web, 2027)).carried, 10);
  app.settings.set({ leave_first_year: 2026 });
});

test('a later first day shortens or cancels earlier leave', async () => {
  const lena = await worker('Lena', { hire_date: '2026-05-04' });
  const cut = (await ask(lena.web, '2026-06-08', '2026-06-16')).data.id;
  const gone = (await ask(lena.web, '2026-06-03')).data.id;
  assert.equal((await hr.web.patch(`/api/employees/${lena.id}`, { hire_date: '2026-06-15' })).status, 200);
  assert.deepEqual({ ...app.db.get('SELECT start_date, end_date, half_days, status FROM leave_requests WHERE id = ?', cut) }, { start_date: '2026-06-15', end_date: '2026-06-16', half_days: 4, status: 'pending' });
  assert.equal(app.db.value('SELECT status FROM leave_requests WHERE id = ?', gone), 'cancelled');
});
