import { menu, signOut } from '../app.js';
import { button, h, icon } from '../lib/ui.js';

/** The complete navigation on phones. */
export function more() {
  return {
    title: 'More',
    body: h('div', { class: 'column' }, menu().map(([group, entries]) => h('nav', { class: 'card menu', 'aria-label': group }, h('h2', null, group),
      h('ul', null, entries.map((entry) => h('li', null, h('a', { href: `#${entry.address}` }, icon(entry.symbol), h('span', null, entry.label))))))), h('div', { class: 'actions' }, h('a', { class: 'button normal', href: '#/profile' }, 'My profile'), button('Sign out', signOut, { kind: 'quiet' }))),
  };
}
