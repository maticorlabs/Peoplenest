// Start, addresses and the frame around all pages.
import { del, events, get, setCsrf } from './lib/api.js';
import { fill, h, icon, mark } from './lib/dom.js';
import { hasTeam, isAdmin, isStaff, state } from './lib/state.js';
import { applyTheme } from './lib/theme.js';
import { button, dialog, empty, note, showError, tile } from './lib/ui.js';

const everybody = () => true;
/** address, module in pages/, function in it, navigation entry [group, label, symbol], who may open it */
const ROUTES = [
  ['/', 'today', 'today', ['Me', 'Today', 'today']],
  ['/leave', 'leave', 'leave', ['Me', 'Leave', 'leave']],
  ['/time', 'time', 'time', ['Me', 'Time', 'time']],
  ['/pay', 'pay', 'pay', ['Me', 'Pay', 'pay']],
  ['/pay/:id', 'pay', 'payslip'],
  ['/expenses', 'expenses', 'expenses', ['Me', 'Expenses', 'expenses']],
  ['/expenses/:id', 'expenses', 'expense'],
  ['/tasks', 'tasks', 'tasks', ['Me', 'Tasks', 'tasks']],
  ['/questions', 'questions', 'questions', ['Me', 'Questions', 'questions']],
  ['/questions/:id', 'questions', 'question'],
  ['/development', 'development', 'development', ['Me', 'Goals', 'goals']],
  ['/guide', 'guide', 'guide', ['Me', 'Guide', 'guide']],
  ['/guide/:name', 'guide', 'guide'],
  ['/team-reviews', 'development', 'teamReviews', null, () => isStaff() || hasTeam()],
  ['/people', 'people', 'people', ['People', 'People', 'people']],
  ['/people/:id', 'person', 'personPage'],
  ['/organisation', 'organisation', 'organisation', ['People', 'Organisation', 'organisation']],
  ['/calendar', 'calendar', 'calendar', ['People', 'Calendar', 'calendar']],
  ['/recruitment', 'recruitment', 'recruitment', ['HR', 'Recruitment', 'recruitment'], isStaff],
  ['/recruitment/:id', 'recruitment', 'candidate', null, isStaff],
  ['/checklists', 'checklists', 'checklists', ['HR', 'Checklists', 'checklists'], isStaff],
  ['/payroll', 'payroll', 'payroll', ['HR', 'Payroll', 'payroll'], isStaff],
  ['/payroll/:id', 'payroll', 'run', null, isStaff],
  ['/announcements', 'announcements', 'announcements', ['HR', 'Announcements', 'news'], isStaff],
  ['/reports', 'reports', 'reports', ['HR', 'Reports', 'reports'], isStaff],
  ['/setup', 'setup', 'setup', ['HR', 'Set-up', 'setup'], isStaff],
  ['/whatsapp', 'whatsapp', 'whatsapp', ['System', 'WhatsApp', 'whatsapp'], isAdmin],
  ['/simulator', 'whatsapp', 'simulator', ['System', 'Simulator', 'simulator'], isAdmin],
  ['/users', 'system', 'users', ['System', 'Users', 'users'], isAdmin],
  ['/backups', 'system', 'backups', ['System', 'Backups', 'backups'], isAdmin],
  ['/audit', 'system', 'audit', ['System', 'Audit log', 'audit'], isAdmin],
  ['/company', 'system', 'company', ['System', 'Company', 'company'], isAdmin],
  ['/news', 'news', 'news'],
  ['/notices', 'news', 'notices'],
  ['/profile', 'profile', 'profile'],
  ['/more', 'more', 'more'],
  ['/welcome', 'access', 'welcome', null, isAdmin],
].map(([address, module, name, entry, allowed = everybody]) => ({
  address, module, name, allowed, group: entry?.[0], label: entry?.[1], symbol: entry?.[2],
  pattern: new RegExp(`^${address.replace(/:\w+/g, '([^/]+)')}$`), keys: [...address.matchAll(/:(\w+)/g)].map((match) => match[1]),
}));
const BOTTOM = ['/', '/leave', '/time'];

const root = document.getElementById('app');
const offlineBar = h('p', { class: 'offline', role: 'alert', hidden: true }, 'No connection. Nothing you enter now will be saved.');
const progress = h('div', { class: 'progress', hidden: true, role: 'progressbar', 'aria-label': 'Loading' });
document.body.prepend(offlineBar, progress);

let running = 0;
let slow = null;
events.busy = (change) => {
  running += change;
  clearTimeout(slow);
  if (running > 0) slow = setTimeout(() => { progress.hidden = false; }, 200);
  else progress.hidden = true;
};
events.offline = (offline) => { offlineBar.hidden = !offline; };
events.signedOut = () => {
  if (!state.session?.signed_in) return;
  state.session = { ...state.session, signed_in: false };
  document.querySelectorAll('dialog[open]').forEach((element) => element.close());
  render();
};

// --- Addresses --------------------------------------------------------------------------------
export function address() {
  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  return { path: path.startsWith('/') ? path : '/', query: Object.fromEntries(new URLSearchParams(query)) };
}
export const go = (path) => {
  if (`#${path}` === location.hash) render();
  else location.hash = path;
};
function match(path) {
  for (const route of ROUTES) {
    const found = route.pattern.exec(path);
    if (found) return { route, params: Object.fromEntries(route.keys.map((key, index) => [key, decodeURIComponent(found[index + 1])])) };
  }
  return null;
}

// --- Frame ------------------------------------------------------------------------------------
const wide = matchMedia('(min-width: 1080px)');
let openGroup = null;

/** [[group, routes]] of everything this person may open. */
export function menu() {
  const groups = new Map();
  for (const route of ROUTES.filter((entry) => entry.label && entry.allowed())) groups.set(route.group, [...(groups.get(route.group) ?? []), route]);
  return [...groups];
}

/** On medium widths the groups fold up, so that everything fits beside the page. */
function navigation(current) {
  const groups = menu();
  const currentGroup = groups.find(([, routes]) => routes.some((route) => isInside(route, current)))?.[0];
  const shown = openGroup ?? currentGroup ?? 'Me';
  const entries = groups.map(([group, routes]) => {
    const list = h('ul', { id: `nav-${group}`, hidden: !wide.matches && group !== shown }, routes.map((route) => h('li', null,
      h('a', { href: `#${route.address}`, 'aria-current': isInside(route, current) ? 'page' : null }, icon(route.symbol), h('span', null, route.label)))));
    if (groups.length === 1) return h('div', { class: 'group' }, list);
    const head = wide.matches ? h('h2', null, group) : h('button', { type: 'button', 'aria-expanded': String(group === shown), 'aria-controls': `nav-${group}`, onclick: () => {
      openGroup = group;
      const next = navigation(current);
      document.querySelector('.side nav').replaceWith(next);
      next.querySelector(`[aria-controls="nav-${group}"]`)?.focus();
    } }, group);
    return h('div', { class: 'group' }, head, list);
  });
  const nav = h('nav', { 'aria-label': 'Main' }, entries);
  requestAnimationFrame(() => nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }));
  return nav;
}
const isInside = (route, path) => (route.address === '/' ? path === '/' : path === route.address || path.startsWith(`${route.address}/`));

const badge = h('span', { class: 'badge', hidden: true });
const bell = h('a', { class: 'button quiet icon-only bell', href: '#/notices', 'aria-label': 'Notices' }, icon('bell'), badge);
export function showUnread(count) {
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.hidden = !count;
  bell.setAttribute('aria-label', count ? `Notices, ${count} new` : 'Notices');
}

export async function signOut() {
  try {
    await del('/api/session');
  } catch (error) {
    if (error.status !== 401) {
      showError(error);
      return;
    }
  }
  location.hash = '/';
  location.reload();
}

function accountMenu() {
  const { user } = state.session;
  return h('button', { type: 'button', class: 'button quiet account', 'aria-label': `Account of ${user.name}`, onclick: () => dialog(user.name, (close) => h('div', { class: 'stack' },
    h('a', { class: 'button normal', href: '#/profile', onclick: () => close() }, 'My profile'), button('Sign out', signOut))) }, tile(user.name, null));
}

const demoBar = () => h('p', { class: 'demo-bar' }, h('span', null, 'Contains demo data. '), isAdmin() && h('button', { type: 'button', onclick: removeDemo }, 'Remove demo data'));
export async function removeDemo() {
  const { confirmation, toast } = await import('./lib/ui.js');
  if (!(await confirmation('Remove demo data', 'All demo people with their leave, times, expenses and payrolls will be deleted. Your own entries stay. This cannot be undone.', 'Remove demo data'))) return;
  try {
    const { kept } = await del('/api/demo');
    toast(kept.length ? `The demo data are removed. Still in use and therefore kept: ${kept.join(', ')}.` : 'The demo data are removed.');
    await start();
  } catch (error) {
    showError(error);
  }
}

const page = h('main', { id: 'page', tabindex: '-1' });
function frame(current) {
  const heading = h('div', { class: 'brand' }, mark(), h('span', null, h('strong', null, 'Peoplenest'), h('small', null, state.session.company)));
  fill(root,
    h('a', { class: 'skip', href: '#page', onclick: (event) => {
      event.preventDefault();
      page.focus();
    } }, 'Skip to the content'),
    h('div', { class: 'shell' },
      h('div', { class: 'side' }, heading, navigation(current)),
      h('div', { class: 'work' }, state.session.demo && demoBar(), page),
      h('nav', { class: 'bottom', 'aria-label': 'Main' }, [...ROUTES.filter((route) => BOTTOM.includes(route.address)), { address: '/more', label: 'More', symbol: 'more' }].map((route) => h('a', {
        href: `#${route.address}`, 'aria-current': isInside(route, current) || (route.address === '/more' && !BOTTOM.includes(current)) ? 'page' : null,
      }, icon(route.symbol), h('span', null, route.label))))));
}
wide.addEventListener('change', () => {
  if (state.session?.signed_in) document.querySelector('.side nav')?.replaceWith(navigation(address().path));
});

// --- Pages ------------------------------------------------------------------------------------
let turn = 0;
let shownPath = null;

/** Draws the page that belongs to the address. Only the newest call may show its result. */
export async function render({ keep = false } = {}) {
  const mine = ++turn;
  const { path, query } = address();
  const access = () => import('./pages/access.js');
  if (path.startsWith('/invitation/')) {
    const node = await (await access()).invitation(path.slice(12));
    if (mine === turn) fill(root, node);
    return;
  }
  if (!state.session?.signed_in) {
    const module = await access();
    if (mine === turn) fill(root, state.session?.needs_setup ? module.setup() : module.signIn());
    return;
  }
  const found = match(path);
  let view;
  try {
    if (!found || !found.route.allowed()) view = { title: 'Page not found', body: empty('This page does not exist or is not meant for you.', h('a', { class: 'button primary', href: '#/' }, 'Go to Today')) };
    else {
      const module = await import(`./pages/${found.route.module}.js`);
      view = await module[found.route.name]({ params: found.params, query, path, refresh: () => render({ keep: true }) });
    }
  } catch (error) {
    if (error.status === 401) return;
    if (error.code === undefined) console.error(error);
    view = { title: error.status === 404 ? 'Not found' : 'This did not work', body: [note('bad', h('p', null, error.message ?? 'The page could not be shown.')), h('div', { class: 'actions' }, button('Try again', () => render()), h('a', { class: 'button quiet', href: '#/' }, 'Go to Today'))] };
  }
  if (mine !== turn) return;
  openGroup = null;
  const position = keep ? scrollY : 0;
  const focused = keep ? document.activeElement?.closest?.('[data-key]')?.dataset.key : null;
  if (!page.isConnected || shownPath !== path) frame(path);
  shownPath = path;
  document.title = `${view.title} - Peoplenest`;
  fill(page,
    h('header', { class: 'top' },
      view.back && h('a', { class: 'button quiet icon-only', href: `#${view.back}`, 'aria-label': 'Back' }, icon('back')),
      h('h1', { tabindex: '-1' }, view.title), h('div', { class: 'tools' }, bell, accountMenu())),
    view.actions && h('div', { class: 'actions page-actions' }, view.actions), view.body);
  page.dataset.shown = location.hash || '#/';
  scrollTo(0, position);
  if (!keep) page.querySelector('h1').focus({ preventScroll: true });
  else if (focused) page.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

/** Asks the server who is signed in and draws everything. */
export async function start() {
  try {
    state.session = await get('/api/session');
  } catch (error) {
    fill(root, h('div', { class: 'starting' }, h('p', null, error.message), button('Try again', start, { kind: 'primary' })));
    return;
  }
  setCsrf(state.session.csrf);
  shownPath = null;
  if (state.session.signed_in) checkNotices();
  await render();
}

// --- Notices ----------------------------------------------------------------------------------
let lastInput = Date.now();
for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, () => { lastInput = Date.now(); }, { passive: true });
export async function checkNotices() {
  try {
    showUnread((await get('/api/notifications')).unread);
  } catch {
    // The next attempt follows in a minute.
  }
}
// A forgotten open page must not keep the session alive.
setInterval(async () => {
  if (!state.session?.signed_in || document.hidden || Date.now() - lastInput > 10 * 60_000) return;
  await checkNotices();
  const now = await get('/api/session').catch(() => null);
  // After midnight or an update of the program the interface starts anew, but never while somebody is typing.
  if (now?.signed_in && !document.querySelector('dialog[open]') && !page.querySelector('form')) {
    if (now.version !== state.session.version) location.reload();
    else if (now.today !== state.session.today) start();
  }
}, 60_000);

addEventListener('hashchange', () => {
  document.querySelectorAll('dialog[open]').forEach((element) => element.close());
  render();
});

applyTheme();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
