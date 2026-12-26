import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { client, DAY, MINUTE, testApp } from '../helpers/app.js';
import { company, PASSWORD } from '../helpers/company.js';

let app;
let admin;
before(async () => { ({ app, admin } = await company()); });
after(() => app.done());

const signIn = async (login, password) => {
  const web = client(app);
  const reply = await web.post('/api/session', { login, password });
  if (reply.data.csrf) web.setCsrf(reply.data.csrf);
  return { web, status: reply.status, message: reply.data.error?.message };
};

test('the set-up works once, only on the PC itself, and checks its fields', async () => {
  const fresh = testApp();
  await fresh.listen(0);
  const web = client(fresh);
  assert.equal((await web.get('/api/session')).data.needs_setup, true);
  const data = {
    company_name: 'A', currency: 'EUR', timezone: 'Europe/Berlin', working_days: [1], first_name: 'B', last_name: 'C', login: 'boss', password: PASSWORD,
  };
  assert.equal((await web.post('/api/setup', data, { 'x-forwarded-for': '203.0.113.9' })).status, 403);
  assert.equal((await web.post('/api/setup', { ...data, timezone: 'Nowhere/City' })).data.error.fields.timezone.length > 0, true);
  assert.equal((await web.post('/api/setup', { ...data, password: 'short' })).status, 400);
  assert.equal((await web.post('/api/setup', { ...data, password: 'boss-is-the-best' })).status, 400);
  const both = await Promise.all([web.post('/api/setup', data), client(fresh).post('/api/setup', { ...data, login: 'other' })]);
  assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 409], 'two at the same time create one administrator');
  assert.equal((await web.post('/api/setup', data)).status, 409);
  assert.equal(fresh.db.value('SELECT count(*) FROM users'), 1);
  await fresh.done();
});

test('unknown names, wrong passwords and locked accounts get the same answer', async () => {
  const eva = await app.addPerson('Eva');
  const unknown = await signIn('nobody', PASSWORD);
  const wrong = await signIn('eva', 'wrong-password');
  assert.equal(unknown.status, 401);
  assert.equal(unknown.message, wrong.message);
  for (let i = 0; i < 4; i++) await signIn('eva', 'wrong-password');
  const locked = await signIn('eva', PASSWORD);
  assert.equal(locked.status, 401);
  assert.equal(locked.message, wrong.message);
  app.clock.advance(15 * MINUTE + 1);
  assert.equal((await signIn('EVA', PASSWORD)).status, 200, 'after the pause, in any case');
  assert.equal(app.db.value('SELECT failed_attempts FROM users WHERE id = ?', eva.userId), 0);
});

test('many parallel guesses do not pass the limit', async () => {
  await app.addPerson('Paul');
  const guesses = Array.from({ length: 12 }, () => signIn('paul', 'wrong-password'));
  await Promise.all(guesses);
  assert.equal((await signIn('paul', PASSWORD)).status, 401);
  assert.equal(app.db.value("SELECT failed_attempts FROM users WHERE login = 'paul'"), 5);
});

test('changing the password needs the old one and ends other sessions', async () => {
  await app.addPerson('Rita');
  const one = await signIn('rita', PASSWORD);
  const two = await signIn('rita', PASSWORD);
  assert.equal((await one.web.post('/api/password', { current: 'wrong', password: 'another-harbour-7' })).status, 400);
  assert.equal((await one.web.post('/api/password', { current: PASSWORD, password: 'another-harbour-7' })).status, 200);
  assert.equal((await one.web.get('/api/session')).data.signed_in, true);
  assert.equal((await two.web.get('/api/session')).data.signed_in, false);
  assert.equal((await signIn('rita', PASSWORD)).status, 401);
});

test('invitations work once and for seven days', async () => {
  const { id } = await app.addPerson('Ivan', { account: false });
  assert.equal((await admin.post(`/api/employees/${id}/account`, {})).status, 400, 'a sign-in name is needed');
  const first = (await admin.post(`/api/employees/${id}/account`, { login: 'ivan' })).data;
  assert.equal(first.purpose, 'invite');
  const second = (await admin.post(`/api/employees/${id}/account`, {})).data;
  const web = client(app);
  assert.equal((await web.get(`/api/invitations/${first.token}`)).status, 404, 'a new link replaces the old one');
  assert.equal((await web.get(`/api/invitations/${second.token}`)).data.name, 'Ivan Muster');
  assert.equal((await web.post(`/api/invitations/${second.token}`, { password: 'my-first-secret' })).status, 200);
  assert.equal((await web.post(`/api/invitations/${second.token}`, { password: 'my-second-secret' })).status, 404);
  assert.equal((await signIn('ivan', 'my-first-secret')).status, 200);

  const late = (await admin.post(`/api/employees/${id}/account`, {})).data;
  assert.equal(late.purpose, 'reset');
  const start = app.clock.now();
  app.clock.advance(7 * DAY + 1);
  assert.equal((await web.get(`/api/invitations/${late.token}`)).status, 404);
  app.clock.set(start);
  assert.equal(app.db.value('SELECT count(*) FROM access_links WHERE token_hash = ?', late.token), 0, 'only the hash is stored');
});

test('HR cannot raise rights or reach administrator accounts', async () => {
  const hr = await app.addPerson('Hanna', { role: 'hr' });
  const other = await app.addPerson('Hugo', { role: 'hr' });
  const worker = await app.addPerson('Willi');
  assert.equal((await hr.web.post(`/api/employees/${app.adminId}/account`, {})).status, 403);
  assert.equal((await hr.web.post(`/api/employees/${other.id}/account`, {})).status, 403);
  assert.equal((await hr.web.post(`/api/employees/${worker.id}/account`, {})).status, 200);
  assert.equal((await hr.web.post(`/api/employees/${worker.id}/account`, { role: 'admin' })).status, 400);
  assert.equal((await hr.web.patch(`/api/users/${hr.userId}`, { role: 'admin' })).status, 403);
  assert.equal((await worker.web.post(`/api/employees/${worker.id}/account`, {})).status, 403);
  for (const path of ['/api/users', '/api/settings', '/api/audit']) {
    assert.equal((await hr.web.get(path)).status, 403, path);
    assert.equal((await worker.web.get(path)).status, 403, path);
    assert.equal((await client(app).get(path)).status, 401, path);
  }
});

test('the last administrator who can sign in stays', async () => {
  const adminUser = app.accounts.userOf(app.adminId).id;
  assert.equal((await admin.patch(`/api/users/${adminUser}`, { role: 'employee' })).data.error.code, 'last_admin');
  assert.equal((await admin.patch(`/api/users/${adminUser}`, { active: false })).data.error.code, 'last_admin');
  const second = await app.addPerson('Anton');
  app.db.run('UPDATE users SET password_hash = NULL WHERE id = ?', second.userId);
  assert.equal((await admin.patch(`/api/users/${second.userId}`, { role: 'admin' })).status, 200);
  assert.equal((await admin.patch(`/api/users/${adminUser}`, { role: 'hr' })).status, 409, 'an invited administrator without password does not count');
});

test('a blocked account loses its sessions at once', async () => {
  const tina = await app.addPerson('Tina');
  assert.equal((await tina.web.get('/api/session')).data.signed_in, true);
  assert.equal((await admin.patch(`/api/users/${tina.userId}`, { active: false })).status, 200);
  assert.equal((await tina.web.get('/api/session')).data.signed_in, false);
  assert.equal((await signIn('tina', PASSWORD)).status, 401);
});

test('settings are checked and audited', async () => {
  assert.equal((await admin.patch('/api/settings', { public_url: 'http://hr.example.com' })).status, 400);
  assert.equal((await admin.patch('/api/settings', { public_url: 'https://hr.example.com/path' })).status, 400);
  assert.equal((await admin.patch('/api/settings', { working_days: [] })).status, 400);
  assert.equal((await admin.patch('/api/settings', { unknown: 1 })).status, 400);
  assert.equal((await admin.patch('/api/settings', { public_url: 'https://hr.example.com/', working_days: [6, 1, 1] })).status, 200);
  const settings = (await admin.get('/api/settings')).data;
  assert.equal(settings.public_url, 'https://hr.example.com');
  assert.deepEqual(settings.working_days, [1, 6]);
  const [entry] = (await admin.get('/api/audit?entity=settings')).data.entries;
  assert.deepEqual(entry.changes.public_url, ['', 'https://hr.example.com']);
  await admin.patch('/api/settings', { public_url: '', working_days: [1, 2, 3, 4, 5] });
  app.db.insert('expenses', { employee_id: app.adminId, spent_on: '2026-01-01', category: 'x', description: 'x', amount: 1, status: 'pending', channel: 'web', created_at: 0 });
  assert.equal((await admin.patch('/api/settings', { currency: 'USD' })).status, 409);
});

test('the audit log contains no passwords, tokens or codes', () => {
  const text = JSON.stringify(app.db.all('SELECT * FROM audit_log'));
  for (const secret of [PASSWORD, 'my-first-secret', 'another-harbour-7']) assert.equal(text.includes(secret), false);
  assert.match(text, /password_set/);
  assert.match(text, /locked/);
});

test('a link from HR ends when the role changes, and the person hears of a reset link', async () => {
  const hr = await app.addPerson('Helga', { role: 'hr' });
  const rosa = await app.addPerson('Rosa');
  const { token } = (await hr.web.post(`/api/employees/${rosa.id}/account`, {})).data;
  assert.match((await rosa.web.get('/api/notifications')).data.notifications[0].text, /Helga Muster has created a link/);
  assert.equal((await admin.patch(`/api/users/${rosa.userId}`, { login: 'rosa.m' })).data.link_ended, false);
  assert.equal((await client(app).get(`/api/invitations/${token}`)).status, 200);
  assert.equal((await admin.patch(`/api/users/${rosa.userId}`, { role: 'admin' })).data.link_ended, true);
  assert.equal((await client(app).post(`/api/invitations/${token}`, { password: 'taken-over-now-1' })).status, 404);
  assert.equal((await signIn('rosa.m', PASSWORD)).status, 200, 'the password is the old one');
});

test('sign-in names ignore the case of all letters', async () => {
  const joerg = await app.addPerson('Jörg');
  const other = await app.addPerson('Otto');
  assert.equal((await signIn('JÖRG', PASSWORD)).status, 200);
  assert.equal((await admin.patch(`/api/users/${other.userId}`, { login: 'JÖRG' })).status, 400);
  assert.equal((await admin.patch(`/api/users/${joerg.userId}`, { login: 'JÖRG' })).status, 200);
});

test('guessing the present password in an open session locks and ends it', async () => {
  const gero = await app.addPerson('Gero');
  const attempt = (current) => gero.web.post('/api/password', { current, password: 'another-harbour-7' });
  for (let i = 0; i < 4; i++) assert.equal((await attempt(`wrong-${i}`)).status, 400);
  assert.equal((await gero.web.get('/api/session')).data.signed_in, true);
  await attempt('wrong-5');
  assert.equal((await gero.web.get('/api/session')).data.signed_in, false);
  assert.equal((await signIn('gero', PASSWORD)).status, 401, 'locked for 15 minutes');
  app.clock.advance(15 * MINUTE + 1);
  assert.equal((await signIn('gero', PASSWORD)).status, 200);
});

test('a new password by link also ends the link with a phone', async () => {
  const wanda = await app.addPerson('Wanda');
  app.db.insert('wa_links', { employee_id: wanda.id, channel: 'whatsapp', phone: '491701234567', linked_at: 0 });
  const { token } = (await admin.post(`/api/employees/${wanda.id}/account`, {})).data;
  assert.equal((await client(app).post(`/api/invitations/${token}`, { password: 'brand-new-secret-1' })).status, 200);
  assert.equal(app.db.value('SELECT count(*) FROM wa_links WHERE employee_id = ?', wanda.id), 0);
});
