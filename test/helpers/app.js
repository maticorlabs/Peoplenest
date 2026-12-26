import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/app.js';

export const CHEAP = { N: 16, r: 1, p: 1 };

export function fakeClock(start) {
  let now = typeof start === 'number' ? start : Date.parse(start);
  return {
    now: () => now,
    set: (time) => { now = typeof time === 'number' ? time : Date.parse(time); },
    advance: (ms) => { now += ms; },
  };
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A complete application on an empty folder. Call `done()` at the end. */
export function testApp({ now = '2026-03-02T09:00:00Z', ...options } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'peoplenest-'));
  const clock = fakeClock(now);
  const logs = [];
  const app = createApp({
    folder, clock, scrypt: CHEAP, log: (level, event, details) => logs.push({ level, event, ...details }), ...options,
  });
  app.logs = logs;
  app.done = async () => {
    await app.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  return app;
}

/** HTTP client that keeps cookie and CSRF token like a browser. */
export function client(app) {
  let cookie = '';
  let csrf = '';
  const call = async (method, path, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const reply = await fetch(`http://127.0.0.1:${app.port}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        connection: 'close', // after a test that blocks for seconds, a reused connection could be one that the server is just closing
        ...(cookie ? { cookie } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = reply.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const bytes = Buffer.from(await reply.arrayBuffer());
    let data = null;
    if ((reply.headers.get('content-type') ?? '').startsWith('application/json')) data = JSON.parse(bytes.toString('utf8'));
    return { status: reply.status, headers: reply.headers, data, bytes, text: bytes.toString('utf8') };
  };
  return {
    call,
    get: (path, headers) => call('GET', path, undefined, headers),
    post: (path, body = {}, headers) => call('POST', path, body, headers),
    patch: (path, body, headers) => call('PATCH', path, body, headers),
    del: (path, headers) => call('DELETE', path, undefined, headers),
    use: (token, csrfToken) => { cookie = `peoplenest_session=${token}`; csrf = csrfToken; },
    setCsrf: (value) => { csrf = value; },
    get cookie() { return cookie; },
  };
}
