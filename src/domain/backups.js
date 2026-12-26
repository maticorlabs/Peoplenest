import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFile, exchangeFile, prepareCopy, writeCopy } from '../core/backup-file.js';
import { localDate, localTime } from '../core/dates.js';
import { openHandle } from '../core/db.js';
import { AppError, notFound } from '../core/errors.js';
import { systemActor } from '../core/audit.js';

export const KEEP = 14;
const NAME = /^peoplenest-(\d{4}-\d{2}-\d{2})-(\d{6})(?:-\d+)?-(daily|manual|before-restore|before-update)\.db$/;

/** A free name such as peoplenest-2026-03-02-101500-manual.db */
export function backupName(folder, now, zone, kind) {
  const start = `peoplenest-${localDate(now, zone)}-${localTime(now, zone, true).replaceAll(':', '')}`;
  let name = `${start}-${kind}.db`;
  for (let copy = 2; existsSync(join(folder, name)); copy++) name = `${start}-${copy}-${kind}.db`;
  return name;
}

export function createBackups({ db, clock, settings, policy, audit, log, folder: data }) {
  const folder = join(data, 'backups');
  const file = join(data, 'peoplenest.db');
  mkdirSync(folder, { recursive: true });
  let problem = null;
  let pause = null;

  const entries = () => readdirSync(folder).map((name) => ({ name, match: NAME.exec(name) })).filter((entry) => entry.match)
    .map(({ name, match }) => ({ name, date: match[1], time: `${match[2].slice(0, 2)}:${match[2].slice(2, 4)}`, kind: match[3], size: statSync(join(folder, name)).size }))
    .sort((a, b) => (a.date + a.time + a.name < b.date + b.time + b.name ? 1 : -1));

  function create(kind) {
    const name = backupName(folder, clock.now(), settings.get('timezone'), kind);
    writeCopy(db.handle, join(folder, name));
    for (const old of entries().filter((entry) => entry.kind === kind).slice(KEEP)) rmSync(join(folder, old.name), { force: true });
    return name;
  }
  const pathOf = (name) => {
    if (!NAME.test(name) || !existsSync(join(folder, name))) throw notFound('This backup');
    return join(folder, name);
  };

  /** Everything between the safety copy and the exchange happens without interruption. */
  function restoreFrom(actor, source, label) {
    const { company } = checkFile(source);
    const next = join(data, 'restore.tmp');
    rmSync(next, { force: true });
    try {
      copyFileSync(source, next);
      checkFile(next);
      prepareCopy(next, clock.now());
      const safety = create('before-restore');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close();
      try {
        exchangeFile(file, next);
      } finally {
        db.replace(openHandle(file));
      }
      audit({ ...systemActor, name: actor.name }, 'restore', 'backup', null, { changes: { file: [null, label], safety_copy: [null, safety] } });
      return { company, safety };
    } finally {
      for (const ending of ['', '-wal', '-shm', '-journal']) rmSync(next + ending, { force: true });
    }
  }
  async function restore(actor, source, label) {
    await pause?.stop();
    try {
      return restoreFrom(actor, source, label);
    } catch (error) {
      if (error instanceof AppError) throw error;
      log('error', 'restore_failed', { error: String(error.stack ?? error) });
      throw new AppError(500, 'restore_failed', 'The backup could not be restored. The present data are unchanged.');
    } finally {
      pause?.resume();
    }
  }

  return {
    folder,
    /** The background work that has to rest during a restore. */
    pauseWith(work) { pause = work; },

    list(actor) {
      policy.requireAdmin(actor);
      return { backups: entries(), keep: KEEP, problem };
    },
    create(actor) {
      policy.requireAdmin(actor);
      const name = create('manual');
      audit(actor, 'create', 'backup', null, { changes: { file: [null, name] } });
      return { name };
    },
    /** Once a day, as soon as the application runs. A failure is shown to the administrator and tried again. */
    daily() {
      const today = localDate(clock.now(), settings.get('timezone'));
      if (entries().some((entry) => entry.kind === 'daily' && entry.date === today)) return false;
      try {
        create('daily');
        problem = null;
        return true;
      } catch (error) {
        problem = 'The last automatic backup failed. Is the disk full?';
        log('error', 'backup_failed', { error: String(error.stack ?? error) });
        return false;
      }
    },
    download(actor, name) {
      policy.requireAdmin(actor);
      const content = readFileSync(pathOf(name));
      audit(actor, 'download', 'backup', null, { changes: { file: [null, name] } });
      return { name, content };
    },
    async restore(actor, name) {
      policy.requireAdmin(actor);
      return restore(actor, pathOf(name), name);
    },
    async restoreUpload(actor, content) {
      policy.requireAdmin(actor);
      const upload = join(data, 'upload.tmp');
      try {
        writeFileSync(upload, content, { mode: 0o600 });
        return await restore(actor, upload, 'uploaded file');
      } finally {
        rmSync(upload, { force: true });
      }
    },
  };
}
