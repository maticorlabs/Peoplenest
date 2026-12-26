import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

/** Runs the real service worker with a small stand-in for the browser. */
function worker(fetch) {
  const listeners = {};
  const stored = new Map();
  const deleted = [];
  const cache = { put: async (path, reply) => stored.set(path, reply), match: async (path) => stored.get(path) };
  vm.runInNewContext(readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (name, listener) => { listeners[name] = listener; }, skipWaiting() {}, clients: { claim: async () => {} } },
    caches: { open: async () => cache, keys: async () => ['old', 'peoplenest-interface-1'], delete: async (name) => deleted.push(name) },
    location: { origin: 'https://hr.example.com' }, URL, fetch,
  });
  const ask = (path, method = 'GET') => {
    let answer = null;
    listeners.fetch({ request: { method, url: new URL(path, 'https://hr.example.com').href }, respondWith: (promise) => { answer = promise; } });
    return answer;
  };
  return { listeners, stored, deleted, ask };
}
const reply = (ok = true) => ({ ok, clone: () => 'copy' });

test('personal data never reach the store of the device', () => {
  const { ask } = worker(async () => reply());
  for (const path of ['/api/today', '/api/payslips/1', '/p/abcdef', '/webhook', '/healthz', '/api/documents/3', 'https://other.example/js/app.js']) assert.equal(ask(path), null, path);
  assert.equal(ask('/', 'POST'), null);
});

test('the interface comes from the server and without a connection from the device', async () => {
  let online = true;
  const { ask, stored } = worker(async () => {
    if (!online) throw new TypeError('offline');
    return reply();
  });
  await ask('/');
  await ask('/js/app.js');
  assert.deepEqual([...stored.keys()], ['/', '/js/app.js']);
  online = false;
  assert.equal(await ask('/js/app.js'), 'copy');
  await assert.rejects(ask('/js/unknown.js'), /offline/);
});

test('errors are not stored and old versions are removed', async () => {
  const { ask, stored, listeners, deleted } = worker(async () => reply(false));
  await ask('/css/app.css');
  assert.equal(stored.size, 0);
  let work;
  listeners.activate({ waitUntil: (promise) => { work = promise; } });
  await work;
  assert.deepEqual(deleted, ['old']);
});
