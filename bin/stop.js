// Used by stop.cmd: asks the running server to finish its work and end.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { answers, folder, readRunning, runningFile } from './config.js';

const note = readRunning();
if (!(await answers(note))) {
  console.log('Peoplenest is not running.');
} else {
  writeFileSync(join(folder, `stop-${note.instance}`), '');
  const limit = Date.now() + 15_000;
  while (existsSync(runningFile) && Date.now() < limit) await wait(200);
  if (existsSync(runningFile)) {
    console.error('Peoplenest did not end within 15 seconds.');
    process.exit(1);
  }
  console.log('Peoplenest has ended.');
}
