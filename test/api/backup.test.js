import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { client, DAY } from '../helpers/app.js';
import { company, PASSWORD } from '../helpers/company.js';

let app;
let admin;
let hr;
let folder;
before(async () => {
  ({ app, admin } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  folder = join(app.folder, 'backups');
});
after(() => app.done());

const signIn = async () => {
  const web = client(app);
  const reply = await web.post('/api/session', { login: 'nora', password: PASSWORD });
  if (reply.status === 200) web.setCsrf(reply.data.csrf);
  return { web, status: reply.status };
};
/** Opens a backup, changes it and returns the changed bytes. */
function altered(name, change) {
  const file = join(app.folder, 'altered.db');
  writeFileSync(file, readFileSync(join(folder, name)));
  const handle = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  handle.exec(change);
  handle.close();
  const bytes = readFileSync(file);
  rmSync(file);
  return bytes;
}

test('a backup contains the data but no way to sign in and no readable token', async () => {
  app.secrets.set('wa_token', 'very-secret-service-token');
  await hr.web.post(`/api/employees/${hr.id}/account`, {}); // refused, only to have a normal request
  await admin.post(`/api/employees/${hr.id}/account`, {});
  const { name } = (await admin.post('/api/backups')).data;
  assert.match(name, /^peoplenest-2026-03-02-100000-manual\.db$/);
  const reply = await admin.get(`/api/backups/${name}`);
  assert.equal(reply.bytes.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal(reply.bytes.includes('very-secret-service-token'), false);
  for (const { token_hash: hash } of app.db.all('SELECT token_hash FROM sessions UNION SELECT token_hash FROM access_links')) assert.equal(reply.bytes.includes(hash), false);
  assert.equal(reply.bytes.includes('Hanna'), true);
  assert.equal(readdirSync(app.folder).includes('master.key'), true);
  assert.deepEqual(readdirSync(folder).filter((entry) => !entry.endsWith('.db')), [], 'no left-over files');
});

test('only administrators have access, names cannot leave the folder', async () => {
  for (const call of [hr.web.get('/api/backups'), hr.web.post('/api/backups'), hr.web.post('/api/restore', Buffer.from('x')), hr.web.get('/api/demo'), hr.web.post('/api/demo')]) {
    assert.equal((await call).status, 403);
  }
  for (const name of ['..%2fpeoplenest.db', '..%5cmaster.key', 'master.key', 'peoplenest-2026-03-02-000000-manual.db']) {
    assert.equal((await admin.get(`/api/backups/${name}`)).status, 404, name);
    assert.equal((await admin.post(`/api/backups/${name}/restore`)).status, 404, name);
  }
});

test('one automatic backup a day, the newest 14 are kept', () => {
  const start = app.clock.now();
  for (let day = 0; day < 16; day++) {
    app.maintenance.tick();
    app.maintenance.tick();
    app.clock.advance(DAY);
  }
  const daily = readdirSync(folder).filter((name) => name.endsWith('-daily.db')).sort();
  assert.equal(daily.length, 14);
  assert.match(daily.at(-1), /2026-03-17/);
  assert.equal(readdirSync(folder).filter((name) => name.endsWith('-manual.db')).length, 1, 'manual backups are counted separately');
  app.travel(start);
});

test('a restore brings back the old state, saves the present one and ends all sessions', async () => {
  let { web } = await signIn();
  await app.addPerson('Before');
  const { name } = (await web.post('/api/backups')).data;
  await app.addPerson('Later');
  const reply = await web.post(`/api/backups/${name}/restore`);
  assert.equal(reply.status, 200, reply.text);
  assert.equal((await web.get('/api/employees')).status, 401);
  assert.equal((await hr.web.get('/api/employees')).status, 401);
  ({ web } = await signIn());
  const names = (await web.get('/api/employees')).data.employees.map((row) => row.first_name);
  assert.ok(names.includes('Before') && !names.includes('Later'));
  assert.equal(app.db.value("SELECT count(*) FROM audit_log WHERE action = 'restore'"), 1);
  assert.equal(app.secrets.get('wa_token'), 'very-secret-service-token', 'same PC, same key');
  // The safety copy brings the later state back.
  await web.post(`/api/backups/${reply.data.safety}/restore`);
  ({ web } = await signIn());
  assert.ok((await web.get('/api/employees')).data.employees.some((row) => row.first_name === 'Later'));
  assert.deepEqual(readdirSync(app.folder).filter((entry) => /tmp|old/.test(entry)), []);
});

test('damaged, foreign, newer and manipulated files are refused and nothing changes', async () => {
  const { web } = await signIn();
  const { name } = (await web.post('/api/backups')).data;
  const good = readFileSync(join(folder, name));
  const damaged = Buffer.from(good);
  damaged.fill(0x55, 8192, 60_000);
  const other = join(app.folder, 'other.db');
  const foreign = new DatabaseSync(other);
  foreign.exec('CREATE TABLE x (y)');
  foreign.close();
  const files = {
    text: Buffer.from('hello'), empty: Buffer.alloc(0), damaged, 'cut off': good.subarray(0, 20_000), foreign: readFileSync(other),
    newer: altered(name, 'PRAGMA user_version = 999'),
    trigger: altered(name, "CREATE TRIGGER evil AFTER INSERT ON sessions BEGIN UPDATE users SET role = 'admin'; END"),
    view: altered(name, 'CREATE VIEW v AS SELECT 1'), column: altered(name, 'ALTER TABLE users ADD COLUMN z TEXT'),
    orphan: altered(name, 'DELETE FROM employees WHERE id = 1'),
    'no administrator': altered(name, "UPDATE users SET role = 'employee'"),
  };
  rmSync(other);
  for (const [kind, bytes] of Object.entries(files)) {
    const reply = await web.post('/api/restore', new Uint8Array(bytes));
    assert.equal(reply.status, 400, `${kind}: ${reply.text}`);
  }
  assert.equal((await web.get('/api/employees')).status, 200, 'still signed in');
  assert.deepEqual(readdirSync(app.folder).filter((entry) => /tmp|old/.test(entry)), []);
  assert.equal((await web.post('/api/restore', new Uint8Array(good))).status, 200);
});

test('a failed backup is reported', async () => {
  const { web } = await signIn();
  const handle = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(app.db), 'handle');
  Object.defineProperty(app.db, 'handle', { configurable: true, get() { throw new Error('disk full'); } });
  app.clock.advance(40 * DAY);
  assert.equal(app.backups.daily(), false);
  delete app.db.handle;
  assert.ok(handle);
  app.travel(app.clock.now());
  assert.match((await web.get('/api/backups')).data.problem ?? '', /failed/);
  assert.equal(app.backups.daily(), true);
  assert.equal((await web.get('/api/backups')).data.problem, null);
});

test('restore without the web application on another PC, and a new password for the administrator', async () => {
  const { web } = await signIn();
  const { name } = (await web.post('/api/backups')).data;
  const other = mkdtempSync(join(tmpdir(), 'peoplenest-other-'));
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const env = { ...process.env, PEOPLENEST_DATA: other, PORT: '4999' };
  try {
    const output = execFileSync(process.execPath, ['bin/restore.js', join(folder, name)], { cwd: root, env, encoding: 'utf8' });
    assert.match(output, /Restored: Lindenwerk/);
    const again = execFileSync(process.execPath, ['bin/restore.js', join(folder, name)], { cwd: root, env, encoding: 'utf8' });
    assert.match(again, /previous data were saved as peoplenest-.*-before-restore\.db/);
    assert.notEqual(spawnSync(process.execPath, ['bin/restore.js', join(root, 'package.json')], { cwd: root, env }).status, 0);
    const link = execFileSync(process.execPath, ['bin/admin-link.js'], { cwd: root, env, encoding: 'utf8' });
    assert.match(link, /"nora":\s+http:\/\/localhost:4999\/#\/invitation\/[\w-]{43}/);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('old texts, links and sessions are cleaned up', () => {
  const now = app.clock.now();
  app.db.insert('wa_inbound', { wa_message_id: 'old', channel: 'whatsapp', employee_id: hr.id, type: 'text', body: 'private', phone: '49', sent_at: 0, received_at: now - 31 * DAY, status: 'done' });
  app.db.insert('wa_inbound', { wa_message_id: 'new', channel: 'whatsapp', employee_id: hr.id, type: 'text', body: 'recent', sent_at: 0, received_at: now - 29 * DAY, status: 'done' });
  app.db.insert('notifications', { employee_id: hr.id, kind: 'x', text: 'unread', created_at: 0 });
  app.db.insert('notifications', { employee_id: hr.id, kind: 'x', text: 'read long ago', created_at: 0, read_at: now - 181 * DAY });
  app.maintenance.clean();
  assert.deepEqual(app.db.all('SELECT body, phone FROM wa_inbound ORDER BY id').map((row) => ({ ...row })), [{ body: null, phone: null }, { body: 'recent', phone: null }]);
  assert.equal(app.db.value("SELECT count(*) FROM notifications WHERE text = 'read long ago'"), 0);
  assert.equal(app.db.value("SELECT count(*) FROM notifications WHERE text = 'unread'"), 1);
});
