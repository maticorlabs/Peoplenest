import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  const { port } = server.address();
  await new Promise((done) => { server.close(done); });
  return port;
}

test('the server starts on an empty folder, refuses a second start and ends when stop asks', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'peoplenest-'));
  const folder = join(parent, 'new', 'data');
  const port = await freePort();
  const started = [];
  /** Runs one of the programs in bin and reports its end. */
  const run = (file, more = {}) => {
    const env = { ...process.env, PORT: String(port), PEOPLENEST_DATA: folder, PEOPLENEST_HOST: '', ...more };
    let child;
    const end = new Promise((done) => {
      child = execFile(process.execPath, [file], { cwd: root, env }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr }));
    });
    started.push({ child, end });
    return end;
  };
  t.after(async () => {
    for (const { child, end } of started) {
      if (child.exitCode === null) child.kill();
      await end;
    }
    rmSync(parent, { recursive: true, force: true, maxRetries: 5 });
  });

  const server = run('bin/server.js');
  const running = join(folder, 'running.json');
  for (let i = 0; i < 300 && !existsSync(running); i++) await wait(100);
  const health = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(health.status, 200);
  assert.ok(existsSync(join(folder, 'peoplenest.db')));

  const second = await run('bin/server.js');
  assert.equal(second.code, 1);
  assert.match(second.stderr, /already running/);
  const taken = await run('bin/server.js', { PEOPLENEST_DATA: join(parent, 'other') });
  assert.equal(taken.code, 1);
  assert.match(taken.stderr, /used by another program/);
  assert.match((await run('bin/server.js', { PEOPLENEST_HOST: 'example.test' })).stderr, /PEOPLENEST_HOST must be one of/);

  assert.match((await run('bin/stop.js')).stdout, /has ended/);
  assert.equal((await server).code, 0);
  assert.equal(existsSync(running), false);
  assert.match((await run('bin/stop.js')).stdout, /not running/);
});
