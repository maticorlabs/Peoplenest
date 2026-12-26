import { act, get, post } from '../lib/api.js';
import { showUnread } from '../app.js';
import { moment } from '../lib/state.js';
import { card, chip, doButton, empty, h } from '../lib/ui.js';

export async function news({ refresh }) {
  const { announcements } = await get('/api/announcements');
  return {
    title: 'News', back: '/',
    body: announcements.length ? h('div', { class: 'column' }, announcements.map((entry) => card(entry.title, { wide: true, hint: `${entry.author ?? 'HR'}, ${moment(entry.published_at)}${entry.department ? `, for ${entry.department}` : ''}`, actions: !entry.seen && chip('new', 'New', 'waiting') },
      h('p', { class: 'text' }, entry.body), !entry.seen && doButton('Mark as read', () => act(`/api/announcements/${entry.id}/seen`), { small: true, after: refresh })))) : card(null, { wide: true }, empty('No news yet.')),
  };
}

export async function notices() {
  const { notifications } = await get('/api/notifications');
  if (notifications.some((entry) => !entry.read_at)) {
    await post('/api/notifications/read', { up_to: notifications[0].id });
    showUnread(0);
  }
  return {
    title: 'Notices',
    body: card(null, { wide: true }, notifications.length ? h('ul', { class: 'lines' }, notifications.map((entry) => h('li', { class: entry.read_at ? null : 'new' },
      h('span', null, entry.link ? h('a', { href: `#${entry.link}` }, entry.text) : entry.text, h('small', null, moment(entry.created_at))), !entry.read_at && chip('new', 'New', 'waiting')))) : empty('Nothing new. Decisions, requests and tasks are announced here.')),
  };
}
