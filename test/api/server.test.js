import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { client, HOUR, testApp } from '../helpers/app.js';
import { isThisPc } from '../../src/http/server.js';

let app;
let session;
before(async () => {
  app = testApp();
  await app.listen(0);
  const person = app.db.insert('employees', {
    number: '1', first_name: 'Ada', last_name: 'Test', employment_type: 'full_time', weekly_minutes: 2400,
    hire_date: '2026-01-01', created_at: 0, updated_at: 0,
  });
  const user = app.db.insert('users', { employee_id: person, login: 'ada', role: 'employee', created_at: 0 });
  session = () => app.sessions.create(user);
});
after(() => app.done());

/** fetch does not allow a foreign Host header. */
const raw = (path, headers) => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port: app.port, path, headers }, (reply) => {
    let text = '';
    reply.on('data', (chunk) => { text += chunk; }).on('end', () => resolve({ status: reply.statusCode, text }));
  }).on('error', reject).end();
});

test('reports health and sends protective headers', async () => {
  const web = client(app);
  const reply = await web.get('/healthz');
  assert.equal(reply.data.status, 'ok');
  const policy = reply.headers.get('content-security-policy');
  assert.match(policy, /script-src 'self'/);
  assert.doesNotMatch(policy, /unsafe/);
  assert.equal(reply.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(reply.headers.get('cache-control'), 'no-store');
});

test('serves only files of the interface', async () => {
  const web = client(app);
  const page = await web.get('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal((await web.get('/', { 'if-none-match': page.headers.get('etag') })).status, 304);
  for (const path of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/src/app.js', '/js/../../package.json', '/data/master.key', '/%']) {
    assert.equal((await raw(path, { host: '127.0.0.1' })).status, 404, path);
  }
});

test('can be installed: manifest, icons in the promised sizes, service worker', async () => {
  const address = (path) => fetch(`http://127.0.0.1:${app.port}${path}`);
  const page = await (await address('/')).text();
  assert.match(page, /rel="manifest" href="\/manifest.webmanifest"/);
  const reply = await address('/manifest.webmanifest');
  assert.match(reply.headers.get('content-type'), /application\/manifest\+json/);
  const manifest = await reply.json();
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  for (const icon of [...manifest.icons.filter((entry) => entry.type === 'image/png'), { src: '/icons/apple-180.png', sizes: '180x180' }]) {
    const image = await address(icon.src);
    assert.equal(image.headers.get('content-type'), 'image/png', icon.src);
    const content = Buffer.from(await image.arrayBuffer());
    assert.equal(`${content.readUInt32BE(16)}x${content.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
  const script = await address('/sw.js');
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.equal(script.headers.get('cache-control'), 'no-cache');
});

test('answers unknown addresses, methods and broken content with clear errors', async () => {
  const web = client(app);
  assert.equal((await web.get('/api/nothing')).status, 404);
  assert.equal((await web.post('/healthz')).status, 405);
  const { token, csrf } = session();
  web.use(token, csrf);
  assert.equal((await web.get('/api/session')).data.user.name, 'Ada Test');
});

test('an action without details may be sent without content, other content must be JSON', async () => {
  const web = client(app);
  const { token, csrf } = session();
  web.use(token, csrf);
  assert.equal((await web.call('POST', '/api/attendance/check-in')).status, 200);
  assert.equal((await web.call('POST', '/api/leave/requests')).status, 400);
  assert.equal((await web.call('POST', '/api/attendance/check-out', Buffer.from('{}'))).status, 415);
});

test('refuses foreign host names unless they are the public address', async () => {
  assert.equal((await raw('/healthz', { host: 'evil.example' })).status, 421);
  app.settings.set({ public_url: 'https://hr.example.com' });
  assert.equal((await raw('/healthz', { host: 'hr.example.com' })).status, 200);
  app.settings.set({ public_url: '' });
});

test('changes need a session, the CSRF token and the own origin', async () => {
  const web = client(app);
  assert.equal((await web.del('/api/session')).status, 401);
  const { token, csrf } = session();
  web.use(token, 'wrong');
  assert.equal((await web.del('/api/session')).data.error.code, 'csrf');
  web.setCsrf(csrf);
  assert.equal((await web.del('/api/session', { origin: 'https://evil.example' })).data.error.code, 'origin');
  assert.equal((await web.del('/api/session', { origin: 'null' })).data.error.code, 'origin');
  assert.equal((await web.get('/api/session')).data.signed_in, true);
  assert.equal((await web.del('/api/session', { origin: `http://127.0.0.1:${app.port}` })).status, 200);
  assert.equal((await web.get('/api/session')).data.signed_in, false);
});

test('sessions end after inactivity, a week, a block or the last working day', async () => {
  const started = app.clock.now();
  const alive = (token) => app.sessions.find(token) !== null;
  const idle = session().token;
  app.clock.advance(11 * HOUR);
  assert.ok(alive(idle));
  app.clock.advance(11 * HOUR);
  assert.ok(alive(idle), 'use extends the session');
  app.clock.advance(13 * HOUR);
  assert.equal(alive(idle), false);

  const long = session().token;
  for (let i = 0; i < 17; i++) {
    app.clock.advance(10 * HOUR);
    if (i < 16) assert.ok(alive(long), `after ${i + 1} steps`);
  }
  assert.equal(alive(long), false);

  app.clock.set(started);
  const blocked = session().token;
  app.db.run('UPDATE users SET active = 0');
  assert.equal(alive(blocked), false);
  app.db.run('UPDATE users SET active = 1');

  const leaving = session().token;
  app.db.run("UPDATE employees SET last_day = '2026-03-02'");
  assert.ok(alive(leaving), 'the last day still counts');
  app.clock.set('2026-03-03T00:30:00Z');
  assert.equal(alive(leaving), false);
  app.db.run('UPDATE employees SET last_day = NULL');
  app.clock.set(started);
});

test('the cookie is marked secure behind the public HTTPS address only', async () => {
  const { token, csrf } = session();
  const web = client(app);
  web.use(token, csrf);
  const reply = await web.del('/api/session');
  assert.match(reply.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(reply.headers.get('set-cookie'), /Secure/);
});

test('internal errors show a reference and nothing technical', async () => {
  const original = app.db.value;
  app.db.value = () => { throw new Error('secret detail'); };
  const web = client(app);
  try {
    app.settings.get = ((get) => (key) => (key === 'public_url' ? '' : get(key)))(app.settings.get);
    const reply = await web.get('/healthz');
    assert.equal(reply.status, 500);
    assert.match(reply.data.error.message, /Reference/);
    assert.doesNotMatch(reply.text, /secret detail/);
  } finally {
    app.db.value = original;
  }
  assert.ok(app.logs.some((entry) => entry.level === 'error' && entry.error.includes('secret detail')));
});

test('only connections from this PC count as local', () => {
  assert.deepEqual(['127.0.0.1', '::1', '::ffff:127.0.0.1', '192.168.1.20', '::ffff:192.168.1.20', '10.127.0.1', undefined].map(isThisPc), [true, true, true, false, false, false, false]);
});
