// Starts Peoplenest in this window. Data folder, port and address come from the environment.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, jsonLog } from '../src/app.js';
import { answers, folder, host, HOSTS, port, readRunning, runningFile } from './config.js';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (!Number.isInteger(port) || port < 1 || port > 65535) fail('PORT must be a number from 1 to 65535.');
if (!HOSTS.includes(host)) fail(`PEOPLENEST_HOST must be one of ${HOSTS.join(', ')}.`);
const before = readRunning();
if (await answers(before)) fail(`Peoplenest is already running with this data folder: http://127.0.0.1:${before.port}`);

let app;
try {
  mkdirSync(folder, { recursive: true });
  app = createApp({ folder, masterKey: process.env.PEOPLENEST_KEY });
  await app.listen(port, host);
  app.start();
} catch (error) {
  fail(error.code === 'EADDRINUSE' ? `Port ${port} is used by another program. Set PORT to another number.` : `Peoplenest cannot start: ${error.message}`);
}
writeFileSync(runningFile, JSON.stringify({ port, instance: app.instance }), { mode: 0o600 });
jsonLog('info', 'started', { port });

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(looking);
  await app.close();
  rmSync(runningFile, { force: true });
  jsonLog('info', 'stopped');
  process.exit(0);
}
// stop.cmd places a file with the instance name; Windows has no other gentle signal between programs.
// Looking for it is safer than fs.watch, which ends the whole process for folders given by their short Windows name.
const request = join(folder, `stop-${app.instance}`);
const looking = setInterval(() => {
  if (!existsSync(request)) return;
  rmSync(request, { force: true });
  stop();
}, 500);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
