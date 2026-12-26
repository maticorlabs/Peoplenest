import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MINUTE } from '../helpers/app.js';
import { company } from '../helpers/company.js';
import { configure, graphStandIn, linkPhone } from '../helpers/whatsapp.js';

let app;
let graph;
let hr;
let lead;
let max;
let sven;
const phones = {};
before(async () => {
  graph = await graphStandIn();
  ({ app } = await company({ graphUrl: graph.url }));
  configure(app);
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  max = await app.addPerson('Max', { manager_id: lead.id });
  sven = await app.addPerson('Sven');
  let number = 1;
  for (const [name, person] of Object.entries({ hr, lead, max, sven })) phones[name] = await linkPhone(app, person, { from: `49170000000${number++}` });
});
after(async () => {
  await app.done();
  await graph.close();
});
beforeEach(() => { graph.sent.length = 0; });

/** Sends texts one after the other and returns the reply to the last one. */
async function say(name, ...texts) {
  let reply;
  for (const body of texts) {
    const start = graph.sent.length;
    await phones[name].text(body);
    const own = graph.sent.slice(start).filter((message) => message.to === numberOf(name));
    assert.equal(own.length, 1, `exactly one reply to "${body}": ${JSON.stringify(own.map((message) => message.text.body))}`);
    reply = own[0].text.body;
  }
  return reply;
}
const numberOf = (name) => app.db.value("SELECT phone FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", { hr, lead, max, sven }[name].id);
const leaves = (person) => app.db.all('SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY id', person.id);

test('the menu can be used with numbers; managers see one more entry', async () => {
  assert.doesNotMatch(await say('max', 'hello'), /Approvals/);
  assert.match(await say('lead', 'menu'), /12 Approvals/);
  assert.match(await say('max', 'menu', '1'), /Annual leave 2026: 20 days left of 20/);
  assert.match(await say('max', 'menu', '99'), /number from 1 to 11/);
  assert.match(await say('max', 'blah blah'), /did not understand[^]*1 Balance/);
});

test('leave step by step is saved only after "yes"', async () => {
  assert.match(await say('max', 'apply leave'), /1 Annual leave \(20 days left\)\n2 Sick leave/);
  assert.match(await say('max', '1'), /first day/);
  assert.match(await say('max', 'someday'), /did not understand the date[^]*write "cancel"/);
  assert.match(await say('max', '4 May'), /First day: Mon 4 May 2026/);
  assert.match(await say('max', '1 May'), /must not be before 4 May 2026/);
  assert.match(await say('max', '6.5.'), /Annual leave, 4-6 May 2026, 3 days\nLeft in 2026 afterwards: 17 days[^]*"yes" or "no"/);
  assert.equal(leaves(max).length, 0);
  assert.match(await say('max', 'maybe'), /reply "yes" or "no"/);
  assert.match(await say('max', 'no'), /Nothing was saved/);
  assert.equal(leaves(max).length, 0);
  assert.match(await say('max', 'apply leave annual leave 4 May to 6 May', 'yes'), /request L\d+ was sent/);
  assert.deepEqual(leaves(max).map((row) => [row.status, row.half_days, row.channel]), [['pending', 6, 'whatsapp']]);
  assert.match(await say('max', 'yes'), /did not understand/, 'a second yes books nothing');
  assert.equal(leaves(max).length, 1);
});

test('half a day and one single day', async () => {
  assert.match(await say('max', 'apply leave', '1', '11 May', 'same'), /1 whole day\n2 morning/);
  assert.match(await say('max', '2'), /11 May 2026 \(morning\), 0.5 days/);
  await say('max', 'cancel');
});

test('the manager gets the reference and decides by reply with the rules of the web application', async () => {
  graph.sent.length = 0;
  await say('max', 'apply leave annual leave 1 June to 2 June', 'yes');
  const { id } = leaves(max).at(-1);
  const notice = graph.sent.find((message) => message.to === numberOf('lead')).text.body;
  assert.ok(notice.includes(`Max Muster asks for leave (L${id})`) && notice.includes(`"approve L${id}"`), notice);
  assert.match(await say('sven', `approve L${id}`), /was not found/);
  assert.match(await say('max', `approve L${id}`), /cannot decide on your own/);
  assert.match(await say('lead', `approve L99999`), /was not found/);
  graph.sent.length = 0;
  assert.match(await say('lead', `Approve l${id}`), /Approved: Max Muster, Annual leave, 1-2 Jun 2026/);
  assert.match(graph.sent.find((message) => message.to === numberOf('max')).text.body, /^Approved: Annual leave/);
  assert.match(await say('lead', `reject L${id} too late`), /already been approved by Lea Muster/);
});

test('approvals without a letter ask back when they are not clear; a rejection needs a reason', async () => {
  app.db.run("UPDATE leave_requests SET status = 'cancelled' WHERE status = 'pending'");
  assert.match(await say('lead', 'approve'), /Nothing is waiting/);
  await max.web.post('/api/expenses', { spent_on: '2026-02-27', category: 'meals', description: 'Lunch', amount: 1_250 });
  const expense = app.db.value('SELECT max(id) FROM expenses');
  app.db.run('UPDATE expenses SET id = 700 WHERE id = ?', expense);
  await say('max', 'leave sick leave today', '1', 'yes');
  app.db.run('PRAGMA defer_foreign_keys = ON');
  const leaveId = leaves(max).at(-1).id;
  assert.match(await say('lead', 'approve'), /Which one do you mean\?\nL\d+ Max[^]*\nE700 Max/);
  assert.match(await say('lead', 'approvals'), /E700 Max Muster: Expense, EUR 12.50 for Lunch/);
  assert.match(await say('lead', 'reject E700'), /Why do you refuse/);
  assert.match(await say('lead', 'Private lunch'), /Not approved: Max Muster/);
  assert.equal(app.db.value('SELECT decision_note FROM expenses WHERE id = 700'), 'Private lunch');
  assert.match(await say('lead', 'approve'), /Approved: Max Muster, Sick leave/, 'only one was left');
  assert.equal(app.db.value('SELECT status FROM leave_requests WHERE id = ?', leaveId), 'approved');
});

test('check in and out at once, twice without a second booking', async () => {
  assert.match(await say('max', 'check in'), /Checked in at 10:00/);
  assert.match(await say('max', 'check in'), /already checked in since 10:00/);
  app.clock.advance(90 * MINUTE);
  assert.match(await say('max', 'Check out'), /Checked out at 11:30. Time: 1:30, total of the day: 1:30/);
  assert.match(await say('max', 'check out'), /not checked in/);
  assert.equal(app.db.value('SELECT count(*) FROM attendance WHERE employee_id = ?', max.id), 1);
});

test('own leave can be withdrawn after confirmation, but not the leave of others', async () => {
  await say('max', 'apply leave annual leave 6 July', '1', 'yes');
  const { id } = leaves(max).at(-1);
  assert.match(await say('max', 'my leave'), new RegExp(`L${id} Annual leave, 6 Jul 2026, 1 day: waiting`));
  assert.match(await say('sven', `cancel leave ${id}`), /was not found/);
  assert.match(await say('max', `cancel leave L${id}`), /Withdraw Annual leave/);
  assert.equal(leaves(max).at(-1).status, 'pending');
  assert.match(await say('max', 'yes'), /Withdrawn/);
  assert.equal(leaves(max).at(-1).status, 'cancelled');
});

test('an expense with a photo; the file arrives before anything is booked', async () => {
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
  graph.files.set('777', photo);
  assert.match(await say('max', 'expense 45.90 Taxi to the airport'), /What was it for\?\n1 Travel/);
  assert.match(await say('max', '1'), /which day/);
  assert.match(await say('max', 'yesterday'), /photo or PDF/);
  await phones.max.image('777');
  assert.match(graph.sent.at(-1).text.body, /EUR 45.90 for Taxi to the airport \(Travel, 1 Mar 2026\), with receipt/);
  graph.files.delete('777');
  const before = app.db.value('SELECT count(*) FROM expenses');
  graph.files.set('777', Buffer.from([0, 1, 2, 3]));
  assert.match(await say('max', 'yes'), /Only PDF, PNG, JPEG/);
  assert.equal(app.db.value('SELECT count(*) FROM expenses'), before, 'nothing without a usable receipt');
  graph.files.set('777', photo);
  assert.match(await say('max', 'yes'), /expense E\d+ was submitted/);
  const id = app.db.value('SELECT max(id) FROM expenses');
  const row = app.db.get('SELECT * FROM documents WHERE expense_id = ?', id);
  assert.deepEqual([row.mime, Buffer.from(row.content).equals(photo)], ['image/jpeg', true]);
  assert.match(await say('max', 'my expenses'), /EUR 45.90, Taxi to the airport: waiting/);
});

test('a photo alone starts an expense', async () => {
  await phones.max.image('778');
  assert.match(graph.sent.at(-1).text.body, /as receipt for an expense. How much/);
  assert.match(await say('max', '12,5', '2', 'Lunch', 'today'), /EUR 12.50 for Lunch \(Meals.*with receipt/);
  assert.match(await say('max', 'skip'), /without receipt/);
  await say('max', 'no');
});

test('questions to HR and answers', async () => {
  assert.match(await say('max', 'ask hr', 'check in'), /Send this to HR\?\n\n"check in"/, 'free text is not taken as a command');
  assert.match(await say('max', 'no'), /Stopped/);
  assert.match(await say('max', 'ask hr How many days do I have?'), /question was sent to HR/);
  const id = app.db.value('SELECT max(id) FROM tickets');
  graph.sent.length = 0;
  await hr.web.post(`/api/tickets/${id}/messages`, { body: 'Twenty.' });
  await app.whatsapp.idle();
  assert.match(graph.sent[0].text.body, /answered your question[^]*Twenty.[^]*"question \d+"/);
  assert.match(await say('max', `question ${id} Thank you`), /was added/);
  assert.match(await say('sven', `question ${id} Let me see`), /was not found/);
  assert.match(await say('max', 'questions'), /How many days/);
});

test('tasks, holidays and news', async () => {
  const task = (await max.web.post('/api/tasks', { employee_id: max.id, title: 'Return the keys', due_date: '2026-03-20' })).data.id;
  assert.match(await say('max', 'my tasks'), new RegExp(`T${task} Return the keys \\(until 20 Mar 2026\\)`));
  assert.match(await say('sven', `done T${task}`), /was not found/);
  assert.match(await say('max', `done T${task}`), /Done: Return the keys/);
  assert.match(await say('max', 'holidays'), /No coming public holidays/);
  await hr.web.post('/api/holidays', { holidays: [{ date: '2026-04-03', name: 'Good Friday' }] });
  assert.match(await say('max', 'holidays'), /Fri 3 Apr 2026: Good Friday/);
  await hr.web.post('/api/announcements', { title: 'Inventory', body: 'On Friday.' });
  assert.match(await say('max', 'news'), /\*Inventory\*\nOn Friday\./);
  assert.equal((await max.web.get('/api/announcements')).data.announcements[0].seen, true);
});

test('a dialogue ends after 15 minutes', async () => {
  await say('max', 'apply leave annual leave 7 September', '1');
  const count = leaves(max).length;
  app.clock.advance(15 * MINUTE);
  assert.match(await say('max', 'yes'), /ended after 15 minutes and nothing was saved/);
  assert.equal(leaves(max).length, count);
});

test('another command ends a dialogue', async () => {
  await say('max', 'apply leave', '1');
  assert.match(await say('max', 'balance'), /Your leave/);
  assert.match(await say('max', '4 May'), /did not understand/);
});

test('other kinds of messages are answered politely', async () => {
  await phones.max.post(phones.max.message({ type: 'audio', audio: { id: '1' } }));
  assert.match(graph.sent.at(-1).text.body, /text, photos and PDF files only/);
  graph.sent.length = 0;
  await phones.max.post(phones.max.message({ type: 'reaction', reaction: { emoji: 'x' } }));
  assert.equal(graph.sent.length, 0);
});

test('unlink needs a confirmation', async () => {
  assert.match(await say('sven', 'unlink'), /End the link/);
  await phones.sven.text('yes');
  assert.equal(app.db.value("SELECT count(*) FROM wa_links WHERE employee_id = ?", sven.id), 0);
});

test('the payslip link opens once, only by pressing the button and only for ten minutes', async () => {
  assert.match(await say('max', 'payslip'), /no payslip/);
  await hr.web.post(`/api/employees/${max.id}/salary`, { basis: 'monthly', amount: 300_000, valid_from: '2024-01-01' });
  app.db.run("UPDATE employees SET first_name = '<b>Max</b>' WHERE id = ?", max.id);
  const run = (await hr.web.post('/api/payroll/runs', { month: '2026-02' })).data.id;
  assert.match(await say('max', 'payslip'), /no payslip/, 'drafts are not offered');
  await hr.web.post(`/api/payroll/runs/${run}/calculate`);
  assert.equal((await hr.web.post(`/api/payroll/runs/${run}/approve`)).data.approved, true);
  await app.whatsapp.idle();
  const link = async () => {
    assert.match(await say('max', 'payslip'), /1 February 2026/);
    return new URL((await say('max', '1')).match(/https:\S+/)[0]);
  };
  const open = (url, method) => fetch(`http://127.0.0.1:${app.port}${url.pathname}`, { method });
  const url = await link();
  assert.equal(url.origin, 'https://hr.example.test');
  for (let i = 0; i < 2; i++) {
    const preview = await open(url, 'GET');
    assert.equal(preview.status, 200);
    assert.equal((await preview.text()).includes('3,000.00'), false, 'a preview shows no figures and uses nothing up');
  }
  const [first, second] = await Promise.all([open(url, 'POST'), open(url, 'POST')]);
  assert.deepEqual([first.status, second.status].sort(), [200, 404]);
  const page = first.status === 200 ? first : second;
  const html = await page.text();
  assert.match(html, /EUR 3,000.00/);
  assert.ok(html.includes('&#60;b&#62;Max') && !html.includes('<b>Max'), 'names are shown as text');
  assert.deepEqual([page.headers.get('cache-control'), page.headers.get('referrer-policy')], ['no-store', 'no-referrer']);
  assert.equal((await open(url, 'GET')).status, 404);

  const late = await link();
  app.clock.advance(10 * MINUTE);
  assert.equal((await open(late, 'POST')).status, 404);
  const replaced = await link();
  await link();
  assert.equal((await open(replaced, 'POST')).status, 404, 'a new link replaces the older one');
  assert.equal((await fetch(`http://127.0.0.1:${app.port}/p/${'A'.repeat(43)}`)).status, 404);
  const stored = JSON.stringify([app.db.all('SELECT * FROM payslip_links'), app.db.all('SELECT body FROM wa_outbox'), app.logs]);
  assert.equal(stored.includes(late.pathname.slice(3)), false, 'the secret part is not kept anywhere');
  assert.equal(app.db.value('SELECT count(*) FROM payslips WHERE employee_id <> ?', max.id), 0);
});
