// Used by start.cmd: starts the server in the background if necessary and opens the browser.
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { answers, folder, port, readRunning, root } from './config.js';

const openBrowser = (address) => {
  if (process.env.PEOPLENEST_NO_BROWSER) return;
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', address], { stdio: 'ignore', windowsVerbatimArguments: true });
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [address], { stdio: 'ignore' }).on('error', () => {});
};

let note = readRunning();
if (!(await answers(note))) {
  mkdirSync(folder, { recursive: true });
  const logFile = join(folder, 'server.log');
  const large = (() => {
    try {
      return statSync(logFile).size > 5_000_000;
    } catch {
      return false;
    }
  })();
  const output = openSync(logFile, large ? 'w' : 'a');
  const child = spawn(process.execPath, [join(root, 'bin', 'server.js')], {
    cwd: root, detached: true, windowsHide: true, stdio: ['ignore', output, output],
  });
  let ended = false;
  child.on('exit', () => { ended = true; });
  child.unref();
  const limit = Date.now() + 60_000;
  do {
    await wait(300);
    note = readRunning();
  } while (!ended && Date.now() < limit && !(await answers(note)));
  if (ended || !(await answers(note))) {
    console.error('Peoplenest did not start. The last lines of the log:');
    console.error(readFileSync(logFile, 'utf8').trim().split('\n').slice(-5).join('\n'));
    process.exit(1);
  }
}
const address = `http://localhost:${note.port}/`;
console.log(`Peoplenest is running: ${address}`);
console.log('Use stop.cmd to end it. You may close this window.');
if (note.port !== port && process.env.PORT) console.log(`It was already running on port ${note.port}.`);
openBrowser(address);
