import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { company } from '../helpers/company.js';

const PDF = Buffer.from('%PDF-1.4\n%%EOF');
let app;
let hr;
let lead;
let max;
let stranger;
before(async () => {
  ({ app } = await company());
  hr = await app.addPerson('Hanna', { role: 'hr' });
  lead = await app.addPerson('Lea');
  max = await app.addPerson('Max', { manager_id: lead.id });
  stranger = await app.addPerson('Sven');
});
after(() => app.done());

const submit = (web, more = {}) => web.post('/api/expenses', { spent_on: '2026-02-27', category: 'travel', description: 'Train to the customer', amount: 4_590, ...more });
const decide = (web, id, approve, note) => web.post(`/api/approvals/E${id}`, { approve, note });

test('from the receipt to the payment', async () => {
  const { id } = (await submit(max.web)).data;
  const receipt = await max.web.post(`/api/expenses/${id}/receipts?name=ticket.pdf`, PDF);
  assert.equal(receipt.status, 201);
  const [entry] = (await lead.web.get('/api/approvals')).data.approvals;
  assert.equal(entry.detail, 'EUR 45.90 for Train to the customer (Travel, 27 Feb 2026)');
  assert.equal((await lead.web.get(`/api/documents/${entry.receipts[0].id}`)).status, 200);
  assert.equal((await stranger.web.get(`/api/documents/${entry.receipts[0].id}`)).status, 404);
  assert.equal((await decide(max.web, id, true)).status, 403);
  assert.equal((await hr.web.post(`/api/expenses/${id}/paid`)).status, 409, 'not decided yet');
  assert.equal((await decide(lead.web, id, true)).status, 200);
  assert.equal((await decide(hr.web, id, false, 'no')).status, 409);
  assert.equal((await lead.web.post(`/api/expenses/${id}/paid`)).status, 403);
  assert.equal((await max.web.post(`/api/expenses/${id}/receipts?name=late.pdf`, PDF)).status, 409);
  assert.equal((await hr.web.post(`/api/expenses/${id}/paid`)).status, 200);
  assert.equal((await hr.web.post(`/api/expenses/${id}/paid`)).status, 409);
  assert.equal((await max.web.get('/api/expenses')).data.expenses[0].status, 'paid');
});

test('others cannot read, change or decide', async () => {
  const { id } = (await submit(max.web)).data;
  assert.equal((await stranger.web.get(`/api/expenses/${id}`)).status, 404);
  assert.equal((await stranger.web.post(`/api/expenses/${id}/cancel`)).status, 404);
  assert.equal((await stranger.web.post(`/api/expenses/${id}/receipts?name=x.pdf`, PDF)).status, 404);
  assert.equal((await lead.web.post(`/api/expenses/${id}/receipts?name=x.pdf`, PDF)).status, 403);
  assert.equal((await decide(stranger.web, id, true)).status, 404);
  assert.equal((await stranger.web.get('/api/expenses?scope=all')).status, 403);
  assert.equal((await max.web.post(`/api/expenses/${id}/cancel`)).status, 200);
  assert.equal((await decide(lead.web, id, true)).status, 409);
});

test('HR neither decides nor pays the own expense', async () => {
  const { id } = (await submit(hr.web)).data;
  assert.equal((await decide(hr.web, id, true)).status, 403);
  app.db.run("UPDATE expenses SET status = 'approved' WHERE id = ?", id);
  assert.equal((await hr.web.post(`/api/expenses/${id}/paid`)).status, 403);
});

test('wrong entries are explained', async () => {
  for (const [field, value] of [['amount', 0], ['amount', 12.5], ['amount', -100], ['spent_on', '2026-03-03'], ['spent_on', '2023-12-31'], ['category', 'fun'], ['description', ' '], ['status', 'paid'], ['employee_id', 1]]) {
    const reply = await submit(max.web, { [field]: value });
    assert.equal(reply.status, 400, field);
    assert.ok(reply.data.error.fields[field], field);
  }
  const { id } = (await submit(max.web)).data;
  assert.equal((await max.web.post(`/api/expenses/${id}/receipts?name=x.html`, Buffer.from([0, 1, 2]))).status, 400);
});
