import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
const people = {};
before(async () => {
  ({ app } = await company());
  people.boss = await app.addPerson('Boss');
  people.lead = await app.addPerson('Lead', { manager_id: people.boss.id });
  people.worker = await app.addPerson('Worker', { manager_id: people.lead.id });
  people.other = await app.addPerson('Other');
  people.hr = await app.addPerson('Hr', { role: 'hr' });
});
after(() => app.done());

test('levels follow role and reporting line', () => {
  const { policy } = app;
  const { boss, lead, worker, other, hr } = people;
  assert.equal(policy.level(boss.actor, worker.id), 'team', 'indirect report');
  assert.equal(policy.level(lead.actor, worker.id), 'team');
  assert.equal(policy.level(lead.actor, boss.id), 'none', 'not upwards');
  assert.equal(policy.level(lead.actor, other.id), 'none');
  assert.equal(policy.level(worker.actor, worker.id), 'self');
  assert.equal(policy.level(hr.actor, worker.id), 'full');
  assert.equal(policy.level(hr.actor, 99999), 'none');
  assert.deepEqual(policy.teamOf(boss.id).sort(), [lead.id, worker.id].sort());
});

test('nobody decides on their own request', () => {
  const { policy } = app;
  const { boss, lead, worker, other, hr } = people;
  assert.equal(policy.canDecide(worker.actor, worker.id), false);
  assert.equal(policy.canDecide(hr.actor, hr.id), false);
  assert.equal(policy.canDecide(boss.actor, worker.id), true);
  assert.equal(policy.canDecide(other.actor, worker.id), false);
  assert.equal(policy.canDecide(lead.actor, boss.id), false);
  const admin = app.accounts.actorOf(app.accounts.userOf(app.adminId));
  assert.equal(policy.canDecide(admin, app.adminId), false, 'HR could decide');
  app.db.run("UPDATE users SET active = 0 WHERE role = 'hr'");
  assert.equal(policy.canDecide(admin, app.adminId), true, 'nobody else is left');
  app.db.run("UPDATE users SET active = 1 WHERE role = 'hr'");
});

test('requests go to the nearest superior with access, otherwise to HR', () => {
  const { policy } = app;
  const { boss, lead, worker, other, hr } = people;
  assert.deepEqual(policy.askedPeople(worker.id), [lead.id]);
  app.db.run("UPDATE employees SET last_day = '2026-02-28' WHERE id = ?", lead.id);
  assert.deepEqual(policy.askedPeople(worker.id), [boss.id]);
  app.db.run('UPDATE employees SET last_day = NULL WHERE id = ?', lead.id);
  assert.deepEqual(policy.askedPeople(other.id).sort(), [app.adminId, hr.id].sort());
});

test('damaged data with a loop does not block the program', () => {
  const { boss, worker } = people;
  app.db.run('UPDATE employees SET manager_id = ? WHERE id = ?', worker.id, boss.id);
  assert.ok(app.policy.superiors(worker.id).length <= 50);
  app.db.run('UPDATE employees SET manager_id = NULL WHERE id = ?', boss.id);
});

test('service tokens are stored encrypted and recognised as unreadable with another key', () => {
  app.secrets.set('wa_token', 'EAAB-very-secret');
  assert.equal(app.secrets.get('wa_token'), 'EAAB-very-secret');
  assert.equal(app.secrets.state('wa_token'), 'saved');
  const raw = Buffer.from(app.db.value("SELECT value FROM secrets WHERE name = 'wa_token'"));
  assert.equal(raw.includes('very-secret'), false);
  app.db.run("UPDATE secrets SET value = zeroblob(60) WHERE name = 'wa_token'");
  assert.equal(app.secrets.state('wa_token'), 'unreadable');
  app.secrets.set('wa_token', null);
  assert.equal(app.secrets.state('wa_token'), 'missing');
});

test('requests of real people never go to a demo person alone', () => {
  const { worker, boss, lead } = people;
  app.db.run("INSERT INTO demo_records (table_name, record_id) VALUES ('employees', ?)", lead.id);
  assert.deepEqual(app.policy.askedPeople(worker.id), [boss.id]);
  app.db.run('DELETE FROM demo_records');
});
