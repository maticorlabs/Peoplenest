// Copies of the database file and the checks before one is used again.
import { closeSync, existsSync, openSync, readSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from './errors.js';
import { migrate, openHandle, schemaVersion } from './db.js';
import { APPLICATION_ID, migrations } from './migrations.js';

const refused = (message) => new AppError(400, 'invalid_backup', message);

/** What must not survive in a copy: ways to sign in, links and codes. */
export function removeAccess(handle) {
  handle.exec(`PRAGMA secure_delete = ON;
    DELETE FROM sessions; DELETE FROM access_links; DELETE FROM payslip_links; DELETE FROM wa_link_codes; DELETE FROM wa_code_attempts; DELETE FROM wa_dialogs;
    UPDATE wa_outbox SET body = NULL WHERE body LIKE '%/p/%';`);
}

/** Writes a complete and consistent copy, also while the application is running. */
export function writeCopy(handle, target) {
  const temporary = `${target}.tmp`;
  rmSync(temporary, { force: true });
  try {
    handle.prepare('VACUUM INTO ?').run(temporary);
    const copy = new DatabaseSync(temporary, { enableForeignKeyConstraints: true });
    try {
      removeAccess(copy);
      copy.exec('PRAGMA journal_mode = DELETE; VACUUM;');
    } finally {
      copy.close();
    }
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
    rmSync(`${temporary}-journal`, { force: true });
  }
}

const structure = (handle) => handle.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
  .map((row) => JSON.stringify(row)).join('\n');

function expectedStructure(version) {
  const handle = new DatabaseSync(':memory:');
  try {
    for (const step of migrations.slice(0, version)) handle.exec(step);
    return structure(handle);
  } finally {
    handle.close();
  }
}

/** Refuses everything that is not an undamaged Peoplenest database with exactly the known structure. */
export function checkFile(file) {
  if (!existsSync(file)) throw refused('This backup does not exist.');
  const start = Buffer.alloc(16);
  const descriptor = openSync(file, 'r');
  try {
    readSync(descriptor, start, 0, 16, 0);
  } finally {
    closeSync(descriptor);
  }
  if (start.toString('latin1') !== 'SQLite format 3\0') throw refused('This file is not a Peoplenest backup.');
  let handle;
  try {
    handle = new DatabaseSync(file, { readOnly: true });
    handle.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON;');
    const { application_id: application } = handle.prepare('PRAGMA application_id').get();
    const { user_version: version } = handle.prepare('PRAGMA user_version').get();
    if (application !== APPLICATION_ID || version < 1) throw refused('This file is not a Peoplenest backup.');
    if (version > schemaVersion) throw refused('This backup was written by a newer version of Peoplenest. Please update the program first.');
    // First the structure: nothing of an unknown trigger or view may ever run.
    if (structure(handle) !== expectedStructure(version)) throw refused('The structure of this file is not that of a Peoplenest backup.');
    if (Object.values(handle.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw refused('This backup is damaged.');
    if (handle.prepare('PRAGMA foreign_key_check').all().length) throw refused('This backup is damaged: entries that belong together are missing.');
    const admins = handle.prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND password_hash IS NOT NULL").get().n;
    if (!admins) throw refused('This backup contains no administrator who could sign in.');
    return { version, company: JSON.parse(handle.prepare("SELECT value FROM settings WHERE key = 'company_name'").get()?.value ?? '""') };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw refused('This backup is damaged and cannot be read.');
  } finally {
    handle?.close();
  }
}

/** Brings a checked copy to the present version and removes what must not come back to life. */
export function prepareCopy(file, now) {
  const handle = openHandle(file);
  try {
    migrate(handle);
    removeAccess(handle);
    handle.prepare("UPDATE wa_outbox SET status = 'skipped', error = 'Restored from a backup.', updated_at = ? WHERE status = 'queued'").run(now);
    handle.exec("UPDATE wa_inbound SET status = 'ignored' WHERE status = 'received'; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;");
  } finally {
    handle.close();
  }
}

/** Exchanges the database file; on failure the old one stays in place. */
export function exchangeFile(current, next) {
  const old = `${current}.old`;
  rmSync(old, { force: true });
  for (const ending of ['-wal', '-shm']) rmSync(current + ending, { force: true });
  if (existsSync(current)) renameSync(current, old);
  try {
    renameSync(next, current);
  } catch (error) {
    if (existsSync(old)) renameSync(old, current);
    throw error;
  }
  rmSync(old, { force: true });
}
