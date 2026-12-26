// Restores a backup without the web application, for example on a new PC:
//   node bin/restore.js path\to\backup.db
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkFile, exchangeFile, prepareCopy, writeCopy } from '../src/core/backup-file.js';
import { openHandle } from '../src/core/db.js';
import { backupName } from '../src/domain/backups.js';
import { answers, folder, readRunning } from './config.js';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const [source] = process.argv.slice(2);
if (!source) fail('Please give the backup file: node bin/restore.js backup.db');
if (await answers(readRunning())) fail('Peoplenest is running. Please end it with stop.cmd first.');
const file = join(folder, 'peoplenest.db');
const next = join(folder, 'restore.tmp');
try {
  const { company } = checkFile(resolve(source));
  mkdirSync(join(folder, 'backups'), { recursive: true });
  copyFileSync(resolve(source), next);
  prepareCopy(next, Date.now());
  if (existsSync(file)) {
    const name = backupName(join(folder, 'backups'), Date.now(), 'UTC', 'before-restore');
    const handle = openHandle(file);
    try {
      writeCopy(handle, join(folder, 'backups', name));
      handle.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      handle.close();
    }
    console.log(`The previous data were saved as ${name}.`);
  }
  exchangeFile(file, next);
  console.log(`Restored: ${company}. Start Peoplenest with start.cmd. Everybody has to sign in again.`);
} catch (error) {
  fail(`Nothing was changed. ${error.message}`);
} finally {
  for (const ending of ['', '-wal', '-shm', '-journal']) rmSync(next + ending, { force: true });
}
