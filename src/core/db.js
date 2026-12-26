import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { APPLICATION_ID, migrations } from './migrations.js';

const bindable = (value) => (value === undefined ? null : typeof value === 'boolean' ? Number(value) : value);

/** Small wrapper: prepared statements, transactions with savepoints, actions after commit. */
export class Db {
  #handle;
  #statements = new Map();
  #depth = 0;
  #afterCommit = [];

  constructor(handle) {
    this.#handle = handle;
  }

  #statement(sql) {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.#handle.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }

  all(sql, ...values) {
    return this.#statement(sql).all(...values.map(bindable));
  }

  get(sql, ...values) {
    return this.#statement(sql).get(...values.map(bindable));
  }

  value(sql, ...values) {
    const row = this.get(sql, ...values);
    return row === undefined ? undefined : Object.values(row)[0];
  }

  run(sql, ...values) {
    const { changes, lastInsertRowid } = this.#statement(sql).run(...values.map(bindable));
    return { changes: Number(changes), id: Number(lastInsertRowid) };
  }

  /** The id of the row with this name in any case. SQLite itself ignores the case of A to Z only. */
  idByName(table, column, name) {
    const same = (text) => text.normalize('NFC').toLowerCase();
    return this.all(`SELECT id, ${column} AS name FROM ${table}`).find((row) => same(row.name) === same(name))?.id;
  }

  /** Column names come from code, never from a request. */
  insert(table, row) {
    const names = Object.keys(row);
    return this.run(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(row),
    ).id;
  }

  update(table, id, row) {
    const names = Object.keys(row);
    if (!names.length) return 0;
    return this.run(`UPDATE ${table} SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id).changes;
  }

  exec(sql) {
    this.#handle.exec(sql);
  }

  /** For copies of the whole file only. */
  get handle() {
    return this.#handle;
  }

  get inTransaction() {
    return this.#depth > 0;
  }

  /** Runs `work` completely or not at all. An inner call that fails undoes only its own part. */
  tx(work) {
    const depth = this.#depth;
    const pending = this.#afterCommit.length;
    this.exec(depth ? `SAVEPOINT s${depth}` : 'BEGIN IMMEDIATE');
    this.#depth++;
    try {
      const result = work();
      if (result instanceof Promise) throw new TypeError('A transaction must not be asynchronous.');
      this.#depth--;
      this.exec(depth ? `RELEASE s${depth}` : 'COMMIT');
      if (!depth) {
        for (const action of this.#afterCommit.splice(0)) action();
      }
      return result;
    } catch (error) {
      this.#depth = depth;
      this.#afterCommit.length = Math.min(this.#afterCommit.length, pending);
      if (depth) this.exec(`ROLLBACK TO s${depth}; RELEASE s${depth}`);
      else if (this.#handle.isTransaction) this.exec('ROLLBACK');
      throw error;
    }
  }

  afterCommit(action) {
    if (this.#depth) this.#afterCommit.push(action);
    else action();
  }

  close() {
    this.#statements.clear();
    if (this.#handle?.isOpen) this.#handle.close();
  }

  /** Continues with another database file; used by the restore. */
  replace(handle) {
    this.close();
    this.#handle = handle;
  }
}

export function openHandle(file, options = {}) {
  const handle = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000, ...options });
  if (!options.readOnly) handle.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA trusted_schema = OFF;');
  return handle;
}

export const schemaVersion = migrations.length;

/** Brings a file to the present schema. `beforeUpgrade` is called for files that already contain data. */
export function migrate(handle, beforeUpgrade) {
  const { user_version: version } = handle.prepare('PRAGMA user_version').get();
  const { application_id: application } = handle.prepare('PRAGMA application_id').get();
  const tables = handle.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table'").get().n;
  if (tables > 0 && application !== APPLICATION_ID) throw new Error('This file is not a Peoplenest database.');
  if (version > migrations.length) {
    throw new Error('The data was written by a newer version of Peoplenest. Please update the program.');
  }
  if (version > 0 && version < migrations.length) beforeUpgrade?.(version, handle);
  for (let next = version; next < migrations.length; next++) {
    handle.exec('BEGIN IMMEDIATE');
    try {
      handle.exec(migrations[next]);
      handle.exec(`PRAGMA user_version = ${next + 1}; PRAGMA application_id = ${APPLICATION_ID}`);
      handle.exec('COMMIT');
    } catch (error) {
      handle.exec('ROLLBACK');
      throw error;
    }
  }
}

export function openDatabase(file, beforeUpgrade) {
  if (file !== ':memory:' && !existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  const handle = openHandle(file);
  try {
    migrate(handle, beforeUpgrade);
  } catch (error) {
    handle.close();
    throw error;
  }
  return new Db(handle);
}
