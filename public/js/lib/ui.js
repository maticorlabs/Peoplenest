// Building blocks used by all pages.
import { fill, flat, h, icon } from './dom.js';
import { initials, toneOf } from './values.js';

let counter = 0;
export const newId = (name = 'f') => `${name}-${++counter}`;

// --- Messages -------------------------------------------------------------------------------
const messages = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
document.body.append(messages);

/** A dialog covers the page, so messages move to the top one. */
const layer = () => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;

export function toast(text, tone = 'good') {
  const entry = h('p', { class: `toast ${tone}` }, icon(tone === 'bad' ? 'warning' : 'check'), h('span', null, text),
    h('button', { class: 'plain', type: 'button', 'aria-label': 'Close message', onclick: () => entry.remove() }, icon('close')));
  layer().append(messages);
  messages.append(entry);
  setTimeout(() => entry.remove(), tone === 'bad' ? 12_000 : 5_000);
}
export const showError = (error) => toast(error?.message ?? String(error), 'bad');

/** Runs an action, blocks its button meanwhile and shows errors. Returns undefined after an error. */
export async function attempt(work, { button = null, success = null } = {}) {
  if (button) {
    if (button.getAttribute('aria-busy') === 'true') return undefined;
    button.setAttribute('aria-busy', 'true');
  }
  try {
    const result = await work();
    if (success) toast(typeof success === 'function' ? success(result) : success);
    return result ?? true;
  } catch (error) {
    if (error.code === undefined) console.error(error);
    showError(error);
    return undefined;
  } finally {
    button?.removeAttribute('aria-busy');
  }
}

// --- Buttons and small parts ----------------------------------------------------------------
export function button(label, onclick, { kind = 'normal', symbol = null, small = false, ...properties } = {}) {
  const element = h('button', { type: 'button', class: `button ${kind}${small ? ' small' : ''}`, ...properties }, symbol && icon(symbol), h('span', null, label));
  if (onclick) element.addEventListener('click', async () => {
    try {
      await onclick(element);
    } catch (error) {
      showError(error);
    }
  });
  return element;
}
/** A button that calls the server, reports the result and renews the page. */
export const doButton = (label, work, { success, after, ...options } = {}) => button(label, async (element) => {
  const result = await attempt(work, { button: element, success });
  if (result !== undefined) await after?.(result);
}, options);

export const link = (label, href, { kind = null, symbol = null, small = false, ...properties } = {}) => h('a',
  { href, class: kind ? `button ${kind}${small ? ' small' : ''}` : null, ...properties }, symbol && icon(symbol), kind ? h('span', null, label) : label);

const TONES = {
  pending: 'waiting', open: 'waiting', draft: 'waiting', upcoming: 'waiting', queued: 'waiting', assess: 'waiting', self: 'waiting',
  approved: 'good', paid: 'good', done: 'good', active: 'good', answered: 'good', finished: 'good', sent: 'good', delivered: 'good', read: 'good', hired: 'good', shared: 'good',
  rejected: 'bad', failed: 'bad',
};
const WORDS = {
  pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Withdrawn', paid: 'Paid', open: 'Open', answered: 'Answered', closed: 'Closed',
  draft: 'Draft', active: 'Employed', upcoming: 'Starts later', left: 'Left', done: 'Done', dropped: 'Dropped',
};
export const chip = (status, word = WORDS[status] ?? status, tone = TONES[status] ?? 'neutral') => h('span', { class: `chip ${tone}` }, word);

export const tile = (name, group, { large = false } = {}) => h('span', { class: `tile tone-${toneOf(group)}${large ? ' large' : ''}`, 'aria-hidden': 'true' }, initials(name));
export const person = (name, detail, group, href = null) => h('span', { class: 'person' }, tile(name, group),
  h('span', null, href ? h('a', { href }, name) : h('strong', null, name), detail && h('small', null, detail)));

export const empty = (text, ...actions) => h('div', { class: 'empty' }, h('p', null, text), actions.length ? h('div', { class: 'actions' }, actions) : null);
export const note = (tone, ...content) => h('div', { class: `note ${tone}` }, icon(tone === 'good' ? 'check' : 'warning'), h('div', null, content));

/** A framed area with a heading. */
export function card(title, { actions = [], id = null, wide = false, hint = null } = {}, ...content) {
  const heading = newId('h');
  return h('section', { class: `card${wide ? ' wide' : ''}`, 'aria-labelledby': title ? heading : null, id },
    title || flat([actions]).length ? h('header', null, title && h('div', null, h('h2', { id: heading }, title), hint && h('p', { class: 'hint' }, hint)), h('div', { class: 'actions' }, actions)) : null,
    content);
}

/** Pairs of a word and a value; empty ones are left out unless `keep`. */
export const facts = (pairs, { keep = false } = {}) => h('dl', { class: 'facts' }, pairs
  .filter((pair) => pair && (keep || (pair[1] !== null && pair[1] !== undefined && pair[1] !== false && pair[1] !== '')))
  .map(([label, value]) => h('div', null, h('dt', null, label), h('dd', null, value ?? 'Not entered'))));

export const figure = (value, label, tone = '') => h('div', { class: `figure ${tone}` }, h('strong', null, value), h('span', null, label));

/** A line of text that is part of a meter: the numbers are always written next to it. */
export function meter(part, whole, label, tone = '') {
  const bar = h('span', { class: `meter ${tone}`, role: 'img', 'aria-label': label }, h('span', { class: 'fill' }));
  bar.firstChild.style.setProperty('inline-size', `${whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0}%`);
  return bar;
}

/**
 * A table that becomes a list of cards on phones.
 * columns: { label, value(row), num, head } - the column with `head` names the row.
 */
export function table(columns, rows, { caption, foot = null, empty: text = 'No entries.' } = {}) {
  if (!rows.length) return empty(text);
  const cell = (column, content, row) => h(column.head ? 'th' : 'td', {
    class: [column.num && 'num', column.action && 'action', column.date && 'date'].filter(Boolean).join(' ') || null, scope: column.head ? 'row' : null, data: { label: column.head || column.action ? '' : column.label },
  }, content(row));
  return h('div', { class: 'table', tabindex: '0', role: 'region', 'aria-label': caption }, h('table', null,
    h('caption', { class: 'hidden' }, caption),
    h('thead', null, h('tr', null, columns.map((column) => h('th', { scope: 'col', class: column.num ? 'num' : null }, column.action ? h('span', { class: 'hidden' }, column.label) : column.label)))),
    h('tbody', null, rows.map((row) => h('tr', null, columns.map((column) => cell(column, column.value, row))))),
    foot && h('tfoot', null, h('tr', null, columns.map((column) => cell(column, () => foot[column.label] ?? '', null))))));
}

/** Switches between parts of a page; the choice is part of the address. */
export function tabs(entries, current, label) {
  const bar = h('nav', { class: 'tabs', 'aria-label': label }, entries.filter(Boolean).map(([key, text, href]) => h('a', { href, 'aria-current': key === current ? 'page' : null }, text)));
  // On phones the current entry may lie outside of the visible part.
  requestAnimationFrame(() => {
    const entry = bar.querySelector('[aria-current]');
    if (entry && entry.offsetLeft + entry.offsetWidth > bar.clientWidth) bar.scrollLeft = entry.offsetLeft - bar.offsetLeft - 24;
  });
  return bar;
}

/** Previous and next month or year. */
export const stepper = (text, back, forward) => h('div', { class: 'stepper' },
  h('a', { href: back ?? null, class: 'button quiet icon-only', 'aria-label': 'Previous', 'aria-disabled': back ? null : 'true' }, icon('back')), h('strong', { 'aria-live': 'polite' }, text),
  h('a', { href: forward ?? null, class: 'button quiet icon-only', 'aria-label': 'Next', 'aria-disabled': forward ? null : 'true' }, icon('next')));

// --- Dialogs --------------------------------------------------------------------------------
/** content(close) returns what the dialog shows. The promise ends when it closes. */
export function dialog(title, content, { wide = false } = {}) {
  return new Promise((resolve) => {
    const heading = newId('d');
    let result;
    const element = h('dialog', { class: wide ? 'wide' : null, 'aria-labelledby': heading });
    const close = (value) => {
      result = value;
      element.close();
    };
    element.append(h('header', null, h('h2', { id: heading }, title), h('button', { type: 'button', class: 'button quiet icon-only', 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
      h('div', { class: 'content' }, flat([content(close)])));
    element.addEventListener('close', () => {
      document.body.append(messages);
      element.remove();
      resolve(result);
    });
    document.body.append(element);
    element.showModal();
    element.querySelector('.content :is(input, select, textarea, button):not([disabled])')?.focus();
  });
}

export const confirmation = (title, text, label, { danger = true } = {}) => dialog(title, (close) => [
  flat([text]).map((part) => (part instanceof Node ? part : h('p', null, part))),
  h('div', { class: 'actions end' }, button('Cancel', () => close(false)), button(label, () => close(true), { kind: danger ? 'danger' : 'primary' })),
]).then(Boolean);

/** Asks first, then does it. */
export const riskyButton = (label, { title, text, confirm = label, work, success, after, ...options }) => button(label, async (element) => {
  if (!(await confirmation(title, text, confirm))) return;
  const result = await attempt(work, { button: element, success });
  if (result !== undefined) await after?.(result);
}, { kind: 'quiet', ...options });

export { fill, flat, h, icon };
