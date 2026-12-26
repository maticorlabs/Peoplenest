import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { hmacSha256 } from '../../src/core/crypto.js';
import { DAY, HOUR, MINUTE } from '../helpers/app.js';
import { company } from '../helpers/company.js';
import { configure, graphStandIn, linkPhone, NUMBER_ID, phone } from '../helpers/whatsapp.js';

let app;
let admin;
let graph;
let max;
let lea;
let hr;
before(async () => {
  graph = await graphStandIn();
  ({ app, admin } = await company({ graphUrl: graph.url }));
  configure(app);
  hr = await app.addPerson('Hanna', { role: 'hr' });
  max = await app.addPerson('Max');
  lea = await app.addPerson('Lea');
});
after(async () => {
  await app.done();
  await graph.close();
});
beforeEach(async () => {
  await app.whatsapp.idle();
  graph.sent.length = 0;
  graph.next.length = 0;
  app.db.run('DELETE FROM wa_links');
  app.db.run('DELETE FROM wa_code_attempts');
  app.db.run('DELETE FROM wa_outbox');
});
const linked = (person) => app.db.get("SELECT * FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", person.id);
const outbox = () => app.db.all('SELECT * FROM wa_outbox ORDER BY id');

test('the verification request is answered only with the right token', async () => {
  const ask = (token, mode = 'subscribe') => fetch(`http://127.0.0.1:${app.port}/webhook/whatsapp?hub.mode=${mode}&hub.verify_token=${token}&hub.challenge=12345`);
  const right = await ask('verify-me');
  assert.deepEqual([right.status, await right.text()], [200, '12345']);
  assert.equal((await ask('wrong')).status, 403);
  assert.equal((await ask('verify-me', 'other')).status, 403);
});

test('requests without a valid signature answer 401 and have no effect', async () => {
  const device = await linkPhone(app, max);
  const before = app.db.value('SELECT count(*) FROM wa_inbound');
  assert.equal(await device.text('help', { secret: 'another-secret-another' }), 401);
  assert.equal(await device.text('help', { signature: '' }), 401);
  assert.equal(await device.text('help', { signature: 'sha256=' }), 401);
  assert.equal(await device.text('help', { signature: `sha1=${hmacSha256('x', 'y')}` }), 401);
  app.settings.set({ wa_enabled: false });
  assert.equal(await device.text('help'), 401, 'switched off');
  app.settings.set({ wa_enabled: true });
  assert.equal(await device.text('help', { numberId: '999' }), 200, 'another number of the same app is ignored');
  assert.equal(app.db.value('SELECT count(*) FROM wa_inbound'), before);
});

test('linking works with a code from the own session, once and for ten minutes', async () => {
  const device = phone(app);
  const code = async () => (await max.web.post('/api/profile/whatsapp')).data.command;
  const first = await code();
  const second = await code();
  await device.text(first);
  assert.equal(linked(max), undefined, 'a newer code replaces the older one');
  app.clock.advance(10 * MINUTE + 1000);
  await device.text(second);
  assert.equal(linked(max), undefined, 'too old');
  assert.equal(graph.sent.length, 0, 'unknown numbers get no answer');
  const third = await code();
  await device.text(third.toLowerCase().replace('-', ' '));
  assert.equal(linked(max).phone, '491700000001');
  assert.match(graph.texts()[0], /Hello Max Muster, this phone is now linked with Lindenwerk/);
  assert.deepEqual([graph.sent[0].to, graph.sent[0].path, graph.sent[0].token], ['491700000001', `/v26.0/${NUMBER_ID}/messages`, 'Bearer token-for-the-stand-in']);
  const other = phone(app, { from: '491700000009' });
  await other.text(third);
  assert.equal(linked(max).phone, '491700000001', 'used codes are worthless');
  assert.equal((await max.web.get('/api/profile/whatsapp')).data.link.phone_end, '0001');
  assert.ok(!JSON.stringify(app.db.all('SELECT body FROM wa_inbound')).includes(third.slice(5)), 'codes are not stored');
});

test('strangers get no answer, and guessing is stopped after five wrong codes', async () => {
  const stranger = phone(app, { from: '491700000666' });
  await stranger.text('hello');
  await stranger.text('approve L1');
  for (let i = 0; i < 5; i++) await stranger.text(`link AAAA-AAA${i + 2}`);
  const { data } = await max.web.post('/api/profile/whatsapp');
  await stranger.text(data.command);
  assert.equal(linked(max), undefined, 'even the right code is ignored now');
  assert.equal(graph.sent.length, 0);
  assert.equal(app.db.value("SELECT count(*) FROM wa_inbound WHERE phone = '491700000666' OR body = 'hello'"), 0, 'nothing is kept about strangers');
  app.clock.advance(HOUR + 1000);
  const later = (await max.web.post('/api/profile/whatsapp')).data;
  await stranger.text(later.command);
  assert.ok(linked(max));
});

test('a number belongs to one person and is released when its owner changes', async () => {
  const device = await linkPhone(app, max);
  const { data } = await lea.web.post('/api/profile/whatsapp');
  await device.text(data.command);
  assert.equal(linked(lea), undefined);
  assert.match(graph.texts().at(-1), /already linked with another person/);
  // Same number, different WhatsApp account: somebody else has got the number.
  graph.sent.length = 0;
  const heir = phone(app, { user: 'Uother' });
  await heir.text('help');
  assert.equal(linked(max), undefined);
  assert.equal(graph.sent.length, 0);
  assert.match((await max.web.get('/api/notifications')).data.notifications[0].text, /belongs to another WhatsApp account/);
});

test('a person is recognised without a phone number and after a change of number', async () => {
  await linkPhone(app, max);
  await phone(app, { from: null, user: 'U491700000001' }).text('help');
  assert.equal(graph.sent.length, 2);
  await phone(app, { from: '491700000077', user: 'U491700000001' }).text('help');
  assert.equal(linked(max).phone, '491700000077');
  assert.equal(graph.sent.at(-1).to, '491700000077');
  app.db.run('UPDATE wa_links SET phone = NULL');
  await phone(app, { from: null, user: 'U491700000001' }).text('help');
  assert.deepEqual([graph.sent.at(-1).to, graph.sent.at(-1).recipient], [undefined, 'U491700000001']);
});

test('the same message is carried out once and late messages are not carried out', async () => {
  const device = await linkPhone(app, max);
  await device.text('help', { id: 'wamid.same' });
  await Promise.all([device.text('help', { id: 'wamid.same' }), device.text('help', { id: 'wamid.same' })]);
  assert.equal(graph.sent.length, 2, 'link and one help');
  await device.text('help', { at: app.clock.now() - 16 * MINUTE });
  assert.match(graph.texts().at(-1), /long delay and was not carried out/);
});

test('people who are locked or have left are not answered', async () => {
  const device = await linkPhone(app, max);
  graph.sent.length = 0;
  app.db.run('UPDATE users SET active = 0 WHERE id = ?', max.userId);
  await device.text('help');
  assert.equal(graph.sent.length, 0);
  assert.equal(linked(max), undefined, 'the link has ended');
  app.db.run('UPDATE users SET active = 1 WHERE id = ?', max.userId);
});

test('temporary errors are repeated with growing pauses, the order is kept', async () => {
  const device = await linkPhone(app, max);
  graph.sent.length = 0;
  graph.next.push('cut', { status: 429, code: 130429 }, { status: 503 });
  await device.text('help');
  app.whatsapp.outbox.reply(max.id, 'whatsapp', 'second');
  await app.whatsapp.idle();
  assert.equal(graph.sent.length, 0, 'the second message waits for the first');
  for (const pause of [5, 30]) {
    app.clock.advance(pause * 1000 - 1);
    await app.whatsapp.outbox.kick();
    assert.equal(graph.sent.length, 0);
    app.clock.advance(1);
    await app.whatsapp.outbox.kick();
  }
  app.clock.advance(2 * MINUTE);
  await app.whatsapp.outbox.kick();
  assert.deepEqual(graph.sent.map((message) => message.text.body === 'second'), [false, true]);
});

test('after the last attempt or a final refusal the administrator sees the failure and can repeat it', async () => {
  const device = await linkPhone(app, max);
  graph.next.push(...Array(6).fill({ status: 500 }));
  await device.text('help');
  for (const pause of [5, 30, 120, 600, 3600]) {
    app.clock.advance(pause * 1000);
    await app.whatsapp.outbox.kick();
  }
  assert.deepEqual([outbox().at(-1).status, outbox().at(-1).attempts], ['failed', 6]);
  graph.next.push({ status: 401, code: 190 });
  await device.text('help');
  assert.equal(outbox().at(-1).status, 'failed');
  const page = (await admin.get('/api/whatsapp')).data;
  assert.match(page.problems[0].error, /token is not valid any more/);
  assert.equal(JSON.stringify(page).includes('token-for-the-stand-in'), false);
  assert.equal((await hr.web.post(`/api/whatsapp/messages/${page.problems[0].id}/retry`)).status, 403);
  graph.sent.length = 0;
  await admin.post(`/api/whatsapp/messages/${page.problems[0].id}/retry`);
  await app.whatsapp.idle();
  assert.equal(graph.sent.length, 1);
});

test('delivery reports only move forward', async () => {
  const device = await linkPhone(app, max);
  const id = outbox().at(-1).wa_message_id;
  await device.status(id, 'read');
  await device.status(id, 'delivered');
  await device.status(id, 'failed', 131026);
  assert.equal(outbox().at(-1).status, 'read');
  await device.text('help');
  await device.status(outbox().at(-1).wa_message_id, 'failed', 131026);
  assert.deepEqual([outbox().at(-1).status, outbox().at(-1).error], ['failed', 'WhatsApp could not deliver the message (error 131026).']);
});

test('notices go through WhatsApp, outside of 24 hours only as template, and can be switched off', async () => {
  await linkPhone(app, max);
  graph.sent.length = 0;
  const notice = async () => {
    app.notifications.send([max.id, lea.id], { kind: 'x', text: 'Line one\nLine two', hint: 'Reply "help"' });
    await app.whatsapp.idle();
  };
  await notice();
  assert.deepEqual(graph.texts(), ['Line one\nLine two\n\nReply "help"'], 'only linked people');
  app.travel(app.clock.now() + DAY);
  await notice();
  assert.equal(outbox().at(-1).status, 'skipped');
  app.settings.set({ wa_template_name: 'staff_notice', wa_template_language: 'en' });
  await notice();
  assert.deepEqual(graph.sent.at(-1).template, {
    name: 'staff_notice', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Line one Line two Reply "help"' }] }],
  });
  app.settings.set({ wa_template_name: '', wa_notices: false });
  const count = outbox().length;
  await notice();
  assert.equal(outbox().length, count);
  app.settings.set({ wa_notices: true });
});

test('an undone booking sends no notice', async () => {
  await linkPhone(app, max);
  graph.sent.length = 0;
  assert.throws(() => app.db.tx(() => {
    app.notifications.send([max.id], { kind: 'x', text: 'never' });
    throw new Error('undo');
  }));
  await app.whatsapp.idle();
  assert.equal(graph.sent.length, 0);
});

test('HR ends the link of a lost phone, employees only their own', async () => {
  await linkPhone(app, max);
  assert.equal((await lea.web.del(`/api/employees/${max.id}/whatsapp`)).status, 403);
  assert.equal((await hr.web.del(`/api/employees/${max.id}/whatsapp`)).status, 200);
  assert.equal(linked(max), undefined);
  await linkPhone(app, max);
  await max.web.del('/api/profile/whatsapp');
  assert.equal(linked(max), undefined);
});

test('only administrators see and change the connection; tokens are never shown', async () => {
  assert.equal((await hr.web.get('/api/whatsapp')).status, 403);
  assert.equal((await hr.web.patch('/api/whatsapp', { wa_enabled: false })).status, 403);
  assert.equal((await admin.patch('/api/whatsapp', { wa_token: 'abcdefghijklmnopqrstuvwxyz' })).status, 200);
  const page = await admin.get('/api/whatsapp');
  assert.equal(page.text.includes('abcdefghij'), false);
  assert.deepEqual(page.data.secrets, { wa_token: 'saved', wa_app_secret: 'saved' });
  assert.equal(page.data.webhook_url, 'https://hr.example.test/webhook/whatsapp');
  assert.deepEqual((await admin.post('/api/whatsapp/test')).data, { number: '+49 30 5550100', name: 'Lindenwerk' });
  assert.equal((await admin.patch('/api/whatsapp', { wa_token: null })).status, 409, 'not while it is switched on');
  assert.equal((await admin.patch('/api/whatsapp', { wa_api_version: '../v1' })).status, 400);
  const raw = Buffer.from(app.db.value("SELECT value FROM secrets WHERE name = 'wa_token'")).toString('latin1');
  assert.equal(raw.includes('abcdefghij'), false, 'encrypted in the database');
  assert.equal(JSON.stringify(app.db.all('SELECT * FROM audit_log')).includes('abcdefghij'), false);
});

test('an own number is registered with a PIN that is not kept', async () => {
  const before = graph.sent.length;
  assert.equal((await admin.post('/api/whatsapp/register', { account_id: '../1', pin: '123456' })).status, 400);
  assert.equal((await admin.post('/api/whatsapp/register', { account_id: '555', pin: '12345' })).status, 400);
  assert.equal((await max.web.post('/api/whatsapp/register', { account_id: '555', pin: '739201' })).status, 403);
  assert.equal(graph.sent.length, before);
  assert.equal((await admin.post('/api/whatsapp/register', { account_id: '555', pin: '739201' })).status, 200);
  const [subscription, registration] = graph.sent.slice(before);
  assert.match(subscription.path, /^\/v\d+\.\d\/555\/subscribed_apps$/);
  assert.match(registration.path, /\/100200300\/register$/);
  assert.equal(registration.pin, '739201');
  assert.equal(JSON.stringify([app.db.all('SELECT * FROM audit_log'), app.db.all('SELECT * FROM settings'), app.logs]).includes('739201'), false);
  graph.next.push({ status: 400, code: 133005 });
  const refused = await admin.post('/api/whatsapp/register', { account_id: '555', pin: '739201' });
  assert.equal(refused.status, 502);
  assert.match(refused.data.error.message, /PIN/);
});

test('logs contain no numbers, texts or tokens', async () => {
  const device = await linkPhone(app, max);
  graph.next.push({ status: 400, code: 100 });
  await device.text('very private words');
  const logs = JSON.stringify(app.logs);
  for (const secret of ['491700000001', 'very private words', 'token-for', 'verify-me']) assert.equal(logs.includes(secret), false, secret);
});

test('nothing is repeated to a phone that is not linked any more', async () => {
  const device = await linkPhone(app, max);
  graph.next.push({ status: 401, code: 190 });
  await device.text('help');
  const { id, body } = outbox().at(-1);
  assert.ok(body);
  app.db.run("UPDATE wa_links SET phone = '491709999999', wa_user_id = 'U491709999999' WHERE employee_id = ?", max.id);
  graph.sent.length = 0;
  await admin.post(`/api/whatsapp/messages/${id}/retry`);
  await app.whatsapp.idle();
  assert.equal(JSON.stringify(graph.sent).includes('491709999999'), true, 'the present phone');

  graph.next.push({ status: 401, code: 190 });
  app.whatsapp.outbox.reply(max.id, 'whatsapp', 'private');
  await app.whatsapp.idle();
  const failed = outbox().at(-1).id;
  await hr.web.del(`/api/employees/${max.id}/whatsapp`);
  assert.equal(app.db.value('SELECT body FROM wa_outbox WHERE id = ?', failed), null);
  graph.sent.length = 0;
  await admin.post(`/api/whatsapp/messages/${failed}/retry`);
  await app.whatsapp.idle();
  assert.equal(graph.sent.length, 0);
});
