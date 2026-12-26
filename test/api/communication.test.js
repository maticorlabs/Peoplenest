import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

let app;
let hr;
let lead;
let max;
let sven;
let yard;
const messages = [];
before(async () => {
  ({ app } = await company());
  app.hooks.noticed.push((employeeId, notice) => messages.push({ employeeId, ...notice }));
  hr = await app.addPerson('Hanna', { role: 'hr' });
  yard = app.db.insert('departments', { name: 'Yard' });
  lead = await app.addPerson('Lea');
  max = await app.addPerson('Max', { manager_id: lead.id, department_id: yard });
  sven = await app.addPerson('Sven');
});
after(() => app.done());

const news = async (web, scope = '') => (await web.get(`/api/announcements${scope}`)).data.announcements;

test('an announcement reaches only its audience, WhatsApp only on request', async () => {
  const publish = (web, more) => web.post('/api/announcements', { title: 'Inventory', body: 'On Friday.', ...more });
  assert.equal((await publish(lead.web)).status, 403);
  assert.equal((await publish(hr.web, { department_id: 999 })).status, 400);
  const { id } = (await publish(hr.web, { department_id: yard })).data;
  assert.equal(messages.length, 0);
  assert.equal((await news(max.web)).length, 1);
  assert.equal((await news(sven.web)).length, 0);
  assert.equal((await sven.web.post(`/api/announcements/${id}/seen`)).status, 404);
  assert.equal((await sven.web.get('/api/announcements?scope=all')).status, 403);
  await max.web.post(`/api/announcements/${id}/seen`);
  await max.web.post(`/api/announcements/${id}/seen`);
  const [entry] = await news(hr.web, '?scope=all');
  assert.deepEqual([entry.audience, entry.readers], [1, 1]);
  await publish(hr.web, { whatsapp: true });
  assert.ok(messages.some((message) => message.employeeId === sven.id && message.text.includes('On Friday.')));
  assert.ok(!messages.some((message) => message.employeeId === hr.id), 'not to the author');
  assert.equal((await max.web.del(`/api/announcements/${id}`)).status, 403);
  assert.equal((await hr.web.del(`/api/announcements/${id}`)).status, 200);
});

test('questions are visible to the person and HR only and notify the other side', async () => {
  const { id } = (await max.web.post('/api/tickets', { subject: 'Tax form', body: 'Where do I find it?\nThanks' })).data;
  assert.match((await hr.web.get('/api/notifications')).data.notifications[0].text, /Max Muster has a question/);
  for (const web of [lead.web, sven.web]) {
    assert.equal((await web.get(`/api/tickets/${id}`)).status, 404);
    assert.equal((await web.post(`/api/tickets/${id}/messages`, { body: 'x' })).status, 404);
    assert.equal((await web.post(`/api/tickets/${id}/close`)).status, 404);
  }
  await hr.web.post(`/api/tickets/${id}/messages`, { body: 'In your documents.' });
  let ticket = (await max.web.get(`/api/tickets/${id}`)).data;
  assert.deepEqual([ticket.status, ticket.messages[1].from_hr, ticket.messages[1].author], ['answered', true, 'Hanna Muster']);
  const notice = messages.findLast((message) => message.employeeId === max.id);
  assert.match(notice.text, /In your documents/);
  await hr.web.post(`/api/tickets/${id}/messages`, { body: 'Done', close: true });
  assert.equal((await max.web.get(`/api/tickets/${id}`)).data.status, 'closed');
  await max.web.post(`/api/tickets/${id}/messages`, { body: 'One more question' });
  ticket = (await hr.web.get('/api/tickets?scope=all&status=open')).data.tickets;
  assert.deepEqual(ticket.map((row) => row.id), [id], 'an answer opens the question again');
});

test('goals belong to the person, the line above and HR', async () => {
  const { id } = (await lead.web.post(`/api/employees/${max.id}/goals`, { title: 'Forklift licence', due_date: '2026-06-30' })).data;
  assert.equal((await max.web.patch(`/api/goals/${id}`, { progress: 40 })).status, 200);
  assert.equal((await max.web.patch(`/api/goals/${id}`, { progress: 101 })).status, 400);
  assert.equal((await max.web.patch(`/api/goals/${id}`, { employee_id: sven.id })).status, 400);
  assert.equal((await sven.web.patch(`/api/goals/${id}`, { progress: 0 })).status, 404);
  assert.equal((await sven.web.get(`/api/goals?employee_id=${max.id}`)).status, 404);
  assert.equal((await sven.web.post(`/api/employees/${max.id}/goals`, { title: 'x' })).status, 404);
  await lead.web.patch(`/api/goals/${id}`, { status: 'done' });
  assert.equal((await max.web.get('/api/goals')).data.goals[0].progress, 100);
});

test('each side of a review sees the other text only after it was handed over', async () => {
  assert.equal((await lead.web.post('/api/review-cycles', { name: 'Spring', due_date: '2026-04-30' })).status, 403);
  assert.equal((await hr.web.post('/api/review-cycles', { name: 'Spring', due_date: '2026-04-30' })).status, 201);
  assert.equal((await hr.web.post('/api/review-cycles', { name: 'SPRING', due_date: '2026-04-30' })).status, 400);
  const own = async (web) => (await web.get('/api/reviews')).data.reviews[0];
  const { id } = await own(max.web);
  const teamView = async (web) => (await web.get('/api/reviews?scope=team')).data.reviews.find((row) => row.id === id);
  await max.web.post(`/api/reviews/${id}/self`, { text: 'Draft of mine' });
  assert.equal((await teamView(lead.web)).self_text, null);
  assert.equal(await teamView(sven.web), undefined);
  await max.web.post(`/api/reviews/${id}/self`, { text: 'My year', done: true });
  assert.equal((await teamView(lead.web)).self_text, 'My year');
  assert.equal((await max.web.post(`/api/reviews/${id}/self`, { text: 'Other' })).status, 409);

  assert.equal((await max.web.post(`/api/reviews/${id}/assessment`, { text: 'Great', rating: 5, share: true })).status, 403);
  assert.equal((await sven.web.post(`/api/reviews/${id}/assessment`, { text: 'x', rating: 1 })).status, 404);
  assert.equal((await lead.web.post(`/api/reviews/${id}/assessment`, { text: 'x', rating: 4.5 })).status, 400);
  await lead.web.post(`/api/reviews/${id}/assessment`, { text: 'Secret draft', rating: 4 });
  assert.equal(JSON.stringify(await own(max.web)).includes('Secret draft'), false);
  assert.equal((await own(max.web)).rating, null);
  assert.equal((await max.web.post(`/api/reviews/${id}/acknowledge`)).status, 404);
  assert.equal((await lead.web.post(`/api/reviews/${id}/assessment`, { text: 'Good', share: true })).status, 400, 'a rating is needed');
  await lead.web.post(`/api/reviews/${id}/assessment`, { text: 'Good work', rating: 4, share: true });
  assert.equal((await lead.web.post(`/api/reviews/${id}/assessment`, { text: 'Changed', rating: 1 })).status, 409);
  const shared = await own(max.web);
  assert.deepEqual([shared.manager_text, shared.rating, shared.state], ['Good work', 4, 'shared']);
  await max.web.post(`/api/reviews/${id}/acknowledge`);
  assert.equal((await own(max.web)).state, 'finished');

  // HR staff must not see their own undisclosed assessment either.
  const hrReview = await own(hr.web);
  await app.db.run("UPDATE reviews SET manager_text = 'about Hanna', rating = 2 WHERE id = ?", hrReview.id);
  assert.equal((await own(hr.web)).manager_text, null);
  assert.equal((await hr.web.post(`/api/reviews/${hrReview.id}/assessment`, { text: 'me', rating: 5 })).status, 403);
  const [cycle] = (await hr.web.get('/api/review-cycles')).data.cycles;
  assert.deepEqual([cycle.people, cycle.shared], [5, 1]);
  assert.equal((await hr.web.del(`/api/review-cycles/${cycle.id}`)).status, 409);
});
