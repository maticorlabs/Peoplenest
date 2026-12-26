// Every page in three sizes and both appearances: nothing sticks out, everything has a name and can be read.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { browser, NARROW, PHONE, WIDE } from '../helpers/browser.js';
import { company } from '../helpers/company.js';

let app;
let edge;
let ids;
before(async () => {
  const set = await company({ now: '2026-03-02T09:00:00Z' });
  app = set.app;
  assert.equal((await set.admin.post('/api/demo')).status, 200);
  await set.admin.post('/api/holidays', { holidays: [{ date: '2026-03-20', name: 'Company day' }] });
  await set.admin.post('/api/backups');
  // A draft of the present month: one of the demo people begins in it and has no salary yet.
  const draft = (await set.admin.post('/api/payroll/runs', { month: '2026-03' })).data.id;
  ids = {
    draft, nora: app.db.value("SELECT id FROM users WHERE login = 'nora'"), jonas: app.db.value("SELECT id FROM users WHERE login = 'demo.jonas'"), mira: app.db.value("SELECT id FROM users WHERE login = 'demo.mira'"),
    person: app.db.value("SELECT employee_id FROM users WHERE login = 'demo.mira'"), run: app.db.value('SELECT id FROM payroll_runs'), slip: app.db.value('SELECT id FROM payslips'),
    candidate: app.db.value('SELECT id FROM candidates'), question: app.db.value('SELECT id FROM tickets'), expense: app.db.value('SELECT id FROM expenses'),
  };
  edge = await browser();
});
after(async () => {
  await edge?.close();
  await app?.done();
});

const OWN = () => ['/', '/leave', '/time', '/pay', '/expenses', '/tasks', '/questions', '/development', '/notices', '/profile', '/more', '/news', '/guide', '/guide/daily', '/guide/whatsapp', '/people', '/organisation', '/calendar?month=2026-03'];
const OFFICE = () => [
  `/pay/${ids.slip}`, `/expenses/${ids.expense}`, `/questions/${ids.question}`, '/team-reviews', ...['overview', 'pay', 'leave', 'time', 'documents', 'tasks', 'account'].map((part) => `/people/${ids.person}?part=${part}`),
  '/organisation?part=lists', '/recruitment', `/recruitment/${ids.candidate}`, '/checklists', '/checklists?part=templates', '/payroll', '/payroll?part=components', `/payroll/${ids.run}`, `/payroll/${ids.draft}`, '/announcements',
  ...['headcount', 'leave', 'attendance', 'payroll', 'expenses'].map((name) => `/reports?name=${name}`), '/setup', '/setup?part=holidays', '/whatsapp', '/simulator', '/users', '/backups', '/audit', '/company',
];

/** Runs in the page and returns a list of defects. */
function inspect() {
  const defects = [];
  const seen = (element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest('[aria-hidden="true"], .hidden, .skip');
  const text = (element) => `${element.tagName.toLowerCase()}.${element.className} "${(element.textContent || element.value || '').trim().slice(0, 40)}"`;
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width) defects.push(`page is ${document.documentElement.scrollWidth} wide instead of ${width}`);
  for (const element of document.querySelectorAll('main *, dialog *')) {
    const box = element.getBoundingClientRect();
    if (box.width && seen(element) && (box.right > width + 1 || box.left < -1) && !element.closest('.table, .tabs, .scroll')) defects.push(`outside: ${text(element)}`);
  }
  const named = (element) => element.labels?.length || element.getAttribute('aria-label')?.trim() || element.getAttribute('aria-labelledby') || element.title || (['A', 'BUTTON'].includes(element.tagName) && element.textContent.trim());
  for (const element of document.querySelectorAll('a[href], button, input, select, textarea')) if (seen(element) && !named(element)) defects.push(`no name: ${text(element)}`);
  // Values that the server does not deliver under the expected name.
  for (const [value] of document.body.innerText.matchAll(/[^\n]*(\bundefined\b|\bNaN\b|\bnull\b|\[object)[^\n]*/g)) defects.push(`missing value: ${value.slice(0, 80)}`);
  for (const link of document.querySelectorAll('a[href]')) if (/undefined|NaN|null|object/.test(link.getAttribute('href')) || !(link.textContent.trim() || link.getAttribute('aria-label'))) defects.push(`link without target or text: ${link.getAttribute('href')}`);
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
  for (const id of new Set(ids)) if (ids.indexOf(id) !== ids.lastIndexOf(id)) defects.push(`id twice: ${id}`);
  for (const attribute of ['aria-describedby', 'aria-labelledby', 'for']) {
    for (const element of document.querySelectorAll(`[${attribute}]`)) for (const id of element.getAttribute(attribute).split(' ')) if (!document.getElementById(id)) defects.push(`${attribute} without target: ${text(element)}`);
  }
  if (document.querySelectorAll('h1').length !== 1) defects.push('not exactly one main heading');
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const channels = (colour) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (element) => {
    for (let at = element; at; at = at.parentElement) {
      const colour = channels(getComputedStyle(at).backgroundColor);
      if (colour[3] === 255) return colour;
    }
    return channels(getComputedStyle(document.documentElement).backgroundColor);
  };
  const reported = new Set();
  for (const element of document.querySelectorAll('body *')) {
    if (![...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) || !seen(element) || element.closest(':disabled, [aria-disabled="true"], option')) continue;
    const style = getComputedStyle(element);
    const [one, two] = [light(channels(style.color)), light(behind(element))].sort((a, b) => b - a);
    const ratio = (one + 0.05) / (two + 0.05);
    const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.6 && Number(style.fontWeight) >= 700);
    const key = `${element.tagName}${element.className}${ratio.toFixed(2)}`;
    if (ratio < (large ? 3 : 4.5) && !reported.has(key)) {
      reported.add(key);
      defects.push(`contrast ${ratio.toFixed(2)}: ${text(element)}`);
    }
  }
  return defects;
}

async function walk(user, paths, size, scheme) {
  const device = await edge.device(app, { size, scheme, token: app.sessions.create(ids[user]).token });
  const defects = [];
  for (const path of paths) {
    await device.open(path);
    if (await device.page.getByRole('heading', { name: /Page not found|Not found|This did not work/ }).count()) defects.push(`${path}: is not shown`);
    for (const defect of await device.page.evaluate(inspect)) defects.push(`${path} (${size.width}, ${scheme}): ${defect}`);
  }
  assert.deepEqual(defects, []);
  device.calm();
  await device.close();
}

test('administrator, phone, dark', () => walk('nora', [...OWN(), ...OFFICE()], PHONE, 'dark'));
test('administrator, narrow window, light', () => walk('nora', [...OWN(), ...OFFICE()], NARROW, 'light'));
test('administrator, wide window, dark', () => walk('nora', OFFICE(), WIDE, 'dark'));
test('manager, narrow window, dark', () => walk('jonas', [...OWN(), '/team-reviews', `/people/${ids.person}?part=time`, `/people/${ids.person}?part=tasks`], NARROW, 'dark'));
test('employee, phone, light', () => walk('mira', OWN(), PHONE, 'light'));

test('employees do not even see the pages of HR and administration', async () => {
  const device = await edge.device(app, { token: app.sessions.create(ids.mira).token });
  for (const path of ['/payroll', '/recruitment', '/checklists', '/reports', '/setup', '/announcements', '/whatsapp', '/simulator', '/users', '/backups', '/audit', '/company']) {
    await device.open(path);
    await device.page.getByRole('heading', { name: 'Page not found' }).waitFor();
    assert.equal(await device.page.locator(`.side a[href="#${path}"]`).count(), 0, path);
  }
  device.calm();
  await device.close();
});

test('dialogs open with the first field, keep the focus and close with Escape', async () => {
  const device = await edge.device(app, { size: PHONE, scheme: 'dark', token: app.sessions.create(ids.nora).token });
  const { page } = device;
  for (const [path, name] of [['/leave', 'Request leave'], ['/people', 'New person'], ['/people', 'Import'], ['/expenses', 'New expense'], ['/time', 'Enter a missing time'], ['/payroll', 'New payroll'], ['/payroll?part=components', 'New addition or deduction'], ['/recruitment', 'New candidate'],
    ['/checklists', 'Start a checklist'], ['/checklists?part=templates', 'New template'], ['/announcements', 'New announcement'], ['/announcements', 'Start a review round'], ['/setup', 'New kind of leave'], ['/setup?part=holidays', 'Enter holidays'], [`/people/${ids.person}?part=pay`, 'New salary'], [`/people/${ids.person}?part=leave`, 'Correct the balance']]) {
    await device.open(path);
    const opener = device.button(name);
    await opener.click();
    await device.dialog().waitFor();
    assert.deepEqual(await page.evaluate(inspect), [], name);
    assert.ok(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement)), `${name}: focus`);
    await page.keyboard.press('Escape');
    await device.dialog().waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.textContent), name, 'the focus returns to the button');
  }
  device.calm();
  await device.close();
});

test('without a connection the installed app opens and explains itself', async () => {
  const device = await edge.device(app, { size: PHONE, serviceWorkers: 'allow', token: app.sessions.create(ids.mira).token });
  const { page, context } = device;
  await device.open('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.locator('main[data-shown="#/"]').waitFor();
  const stored = await page.evaluate(async () => {
    const all = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) all.push(new URL(request.url).pathname);
    return all;
  });
  assert.ok(stored.includes('/') && stored.includes('/js/app.js'));
  assert.deepEqual(stored.filter((path) => !/^\/(|manifest\.webmanifest|(js|css|icons)\/.+)$/.test(path)), []);
  await context.setOffline(true);
  await page.reload();
  await device.says('No connection to the server. Nothing was saved.');
  await context.setOffline(false);
  await device.button('Try again').click();
  await page.locator('main[data-shown="#/"]').waitFor();
  await device.close();
});
