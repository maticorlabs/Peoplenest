// The main journeys through the real interface, each person on an own device.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { testApp } from '../helpers/app.js';
import { browser, NARROW, PHONE } from '../helpers/browser.js';
import { company, PASSWORD } from '../helpers/company.js';

// Monday morning, 10:00 in Berlin.
const now = '2026-03-02T09:00:00Z';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let edge;
before(async () => { edge = await browser(); });
after(() => edge.close());
const signedIn = (app, person, options) => edge.device(app, { token: app.sessions.create(person.userId).token, ...options });

test('from the first start to a decided leave request', async () => {
  const app = testApp({ now });
  await app.listen(0);
  try {
    const admin = await edge.device(app, { size: NARROW });
    await admin.page.goto(admin.base);
    const { page } = admin;
    await page.getByLabel('Company name').fill('Lindenwerk');
    await page.getByLabel('Currency').selectOption({ label: 'EUR - Euro' });
    await page.getByLabel('Time zone').selectOption({ label: 'Europe/Berlin' });
    await page.getByLabel('First name').fill('Nora');
    await page.getByLabel('Last name').fill('Admin');
    await page.getByLabel('Sign-in name').fill('nora');
    await page.getByLabel('Password').fill('short');
    await admin.button('Create the company').click();
    await admin.says(/at least 10 characters/i);
    await page.getByLabel('Password').fill(PASSWORD);
    await admin.button('Create the company').click();
    await admin.button('Start empty').click();
    await admin.says('First steps');

    await admin.open('/people');
    await admin.button('New person').click();
    await page.getByLabel('First name').fill('Mira');
    await page.getByLabel('Last name').fill('<img src=x onerror=alert(1)>');
    await page.getByLabel('First day').fill('2025-05-01');
    await admin.dialog().getByRole('button', { name: /^(Add|Create|Save)/ }).click();
    await admin.dialog().waitFor({ state: 'detached' });
    // The name is shown as text and never becomes part of the page.
    await admin.says('Mira <img src=x onerror=alert(1)>');
    assert.equal(await page.locator('main img').count(), 0);

    const id = app.db.value("SELECT id FROM employees WHERE first_name = 'Mira'");
    await admin.open(`/people/${id}?part=account`);
    await admin.button('Create an invitation').click();
    await page.getByLabel('Sign-in name').fill('mira');
    await admin.dialog().getByRole('button', { name: 'Create the invitation' }).click();
    const address = await page.locator('.code').innerText();
    assert.match(address, /#\/invitation\/[\w-]{20,}$/);
    await page.keyboard.press('Escape');

    const mira = await edge.device(app, { size: PHONE });
    await mira.page.goto(address);
    await mira.says('Your sign-in name is "mira".');
    await mira.page.getByLabel('New password').fill('quiet river stone');
    await mira.page.getByLabel('Repeat the password').fill('quiet river stones');
    await mira.button('Save and sign in').click();
    await mira.says('The two passwords are different.');
    await mira.page.getByLabel('Repeat the password').fill('quiet river stone');
    await mira.button('Save and sign in').click();
    await mira.says(/^(Good (morning|afternoon|evening)|Hello), Mira$/);

    await mira.open('/leave');
    await mira.button('Request leave').click();
    await mira.page.getByLabel('First day', { exact: true }).fill('2026-03-12');
    await mira.page.getByLabel('Last day (optional)', { exact: true }).fill('2026-03-17');
    await mira.says(/4 days/);
    await mira.page.getByLabel('Note').fill('Family visit');
    await mira.dialog().getByRole('button', { name: /Send|Request/ }).click();
    await mira.dialog().waitFor({ state: 'detached' });
    await mira.page.locator('.chip', { hasText: 'Waiting' }).first().waitFor();

    await admin.open('/');
    await admin.says('Family visit');
    await admin.button('Approve', false).first().click();
    await admin.page.getByText('Family visit').waitFor({ state: 'detached' });
    await mira.open('/leave?again=1');
    await mira.page.locator('.chip', { hasText: 'Approved' }).first().waitFor();
    await mira.says('16 days');
    assert.equal(app.db.value("SELECT status FROM leave_requests WHERE note = 'Family visit'"), 'approved');

    await mira.button('Account of', false).click();
    await mira.button('Sign out').click();
    await mira.page.getByLabel('Password').fill('wrong password');
    await mira.page.getByLabel('Sign-in name').fill('mira');
    await mira.button('Sign in').click();
    await mira.says(/name or.*password/i);
    await admin.close();
    await mira.close();
  } finally {
    await app.done();
  }
});

test('working time, expense with receipt and payslip on the phone', async () => {
  const { app } = await company({ now });
  try {
    const mira = await app.addPerson('Mira', { manager_id: app.adminId });
    const phone = await signedIn(app, mira, { size: PHONE });
    await phone.open('/');
    await phone.button('Check in').click();
    await phone.button('Check out').waitFor();
    app.travel('2026-03-02T13:30:00Z');
    await phone.button('Check out').click();
    await phone.says('4:30 hours today');

    await phone.open('/expenses');
    await phone.button('New expense').click();
    await phone.page.getByLabel('Amount').fill('12,50');
    await phone.page.getByLabel('Category').selectOption({ index: 1 });
    await phone.page.getByLabel('What was it for?').fill('Train ticket');
    await phone.page.getByLabel('Receipt').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: PNG });
    await phone.button('Send for approval').click();
    await phone.dialog().waitFor({ state: 'detached' });
    assert.equal(app.db.value('SELECT amount FROM expenses'), 1250);

    const office = await signedIn(app, { userId: app.db.value("SELECT id FROM users WHERE login = 'nora'") }, { size: NARROW });
    await office.open(`/people/${mira.id}?part=pay`);
    await office.button('New salary').click();
    await office.page.getByLabel('Amount').fill('3100');
    await office.page.getByLabel('Valid from').fill('2026-01-01');
    await office.button('Save').click();
    await office.says('EUR 3,100.00 a month');
    await office.open('/payroll');
    await office.button('New payroll').click();
    await office.page.getByLabel('Month').fill('2026-02');
    await office.button('Calculate').click();
    await office.says('Payroll February 2026');
    await office.button('Approve').click();
    await office.dialog().getByRole('button', { name: 'Approve' }).click();
    await office.says('February 2026 is approved.');

    await phone.open('/pay');
    await phone.page.getByRole('link', { name: 'February 2026' }).click();
    await phone.says('Net pay');
    await phone.says('EUR 3,100.00');

    // The link of the messenger, opened in a browser in which nobody is signed in.
    const { url } = app.payslipLinks.create(mira.actor, app.db.value('SELECT id FROM payslips WHERE employee_id = ?', mira.id), phone.base);
    const other = await edge.device(app, { size: PHONE });
    await other.page.goto(url);
    await other.button('Open payslip').click();
    await other.page.getByRole('heading', { name: 'Payslip February 2026' }).waitFor();
    await other.says('Approved on 2 Mar 2026');
    other.calm();
    assert.equal((await other.page.goto(url)).status(), 404, 'only once');
    await other.close();
    phone.calm();
    office.calm();
    await phone.close();
    await office.close();
  } finally {
    await app.done();
  }
});

test('the simulator leads through a leave request like the phone does', async () => {
  const { app, admin } = await company({ now });
  try {
    assert.equal((await admin.post('/api/demo')).status, 200);
    const desk = await signedIn(app, { userId: app.db.value("SELECT id FROM users WHERE login = 'nora'") });
    const id = app.db.value("SELECT employee_id FROM users WHERE login = 'demo.paul'");
    const count = () => app.db.value('SELECT count(*) FROM leave_requests WHERE employee_id = ?', id);
    const earlier = count();
    await desk.open(`/simulator?person=${id}`);
    const last = desk.page.locator('.chat li').last();
    const say = async (text, answer) => {
      await desk.page.getByLabel('Message').fill(text);
      await desk.button('Send').click();
      await last.filter({ hasText: answer }).waitFor();
    };
    await say('leave 20 april 2026 to 21 april 2026', /Which kind of leave/);
    await say('1', /2 days/);
    assert.equal(count(), earlier);
    await say('yes', /sent|requested/i);
    assert.equal(count(), earlier + 1);
    desk.calm();
    await desk.close();
  } finally {
    await app.done();
  }
});

test('backup, change, restore and the removal of the demo data', async () => {
  const { app, admin } = await company({ now });
  try {
    await admin.post('/api/demo');
    const desk = await signedIn(app, { userId: app.db.value("SELECT id FROM users WHERE login = 'nora'") }, { size: NARROW });
    await desk.open('/backups');
    await desk.button('Back up now').click();
    await desk.says('The backup is written.');
    await desk.button('Remove demo data').click();
    await desk.dialog().getByRole('button', { name: 'Remove demo data' }).click();
    await desk.says('The demo data are removed.');
    assert.equal(app.db.value('SELECT count(*) FROM employees'), 1);
    await desk.open('/backups?again=1');
    await desk.button('Restore the backup of', false).last().click();
    await desk.dialog().getByRole('button', { name: 'Restore' }).click();
    await desk.page.getByLabel('Password').waitFor();
    assert.ok(app.db.value('SELECT count(*) FROM employees') > 1);
    await desk.close();
  } finally {
    await app.done();
  }
});
