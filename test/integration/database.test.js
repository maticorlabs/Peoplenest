import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDatabase, schemaVersion } from '../../src/core/db.js';
import { testApp } from '../helpers/app.js';

const withFolder = (work) => {
  const folder = mkdtempSync(join(tmpdir(), 'peoplenest-'));
  try {
    return work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
};

test('creates the folder and schema once and opens the same data again', () => withFolder((folder) => {
  const file = join(folder, 'new', 'x.db');
  const db = openDatabase(file);
  db.insert('departments', { name: 'Sales' });
  assert.equal(db.value('PRAGMA user_version'), schemaVersion);
  assert.throws(() => db.insert('departments', { name: 'SALES' }), /UNIQUE/);
  db.close();
  const again = openDatabase(file);
  assert.equal(again.value('SELECT count(*) FROM departments'), 1);
  again.close();
}));

test('refuses foreign and newer files', () => withFolder((folder) => {
  const foreign = join(folder, 'foreign.db');
  const other = new DatabaseSync(foreign);
  other.exec('CREATE TABLE notes (x)');
  other.close();
  assert.throws(() => openDatabase(foreign), /not a Peoplenest database/);

  const newer = join(folder, 'newer.db');
  const db = openDatabase(newer);
  db.exec(`PRAGMA user_version = ${schemaVersion + 1}`);
  db.close();
  assert.throws(() => openDatabase(newer), /newer version/);
}));

test('transactions are complete or not at all, inner ones can fail alone', () => {
  const db = openDatabase(':memory:');
  const count = () => db.value('SELECT count(*) FROM departments');
  const done = [];
  assert.throws(() => db.tx(() => {
    db.insert('departments', { name: 'A' });
    db.afterCommit(() => done.push('never'));
    throw new Error('stop');
  }), /stop/);
  assert.equal(count(), 0);

  db.tx(() => {
    db.insert('departments', { name: 'A' });
    db.afterCommit(() => done.push('outer'));
    assert.throws(() => db.tx(() => {
      db.insert('departments', { name: 'B' });
      db.afterCommit(() => done.push('inner'));
      throw new Error('inner');
    }), /inner/);
    assert.deepEqual(done, [], 'nothing runs before the commit');
  });
  assert.equal(count(), 1);
  assert.deepEqual(done, ['outer']);
  assert.throws(() => db.tx(async () => {}), TypeError);
  assert.equal(db.inTransaction, false);
  db.close();
});

test('the audit log cannot be changed or shortened', async () => {
  const app = testApp();
  app.audit({ userId: 1, name: 'Test', channel: 'web' }, 'create', 'department', 1, { changes: { name: [null, 'A'] } });
  assert.throws(() => app.db.run('UPDATE audit_log SET actor_name = ?', 'x'), /cannot be changed/);
  assert.throws(() => app.db.run('DELETE FROM audit_log'), /cannot be changed/);
  await app.done();
});
