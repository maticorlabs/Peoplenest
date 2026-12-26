import { act, get } from '../lib/api.js';
import { daysLabel, formatDate, formatMinutes, formatRange } from '../lib/dates.js';
import { clockTime, isAdmin, isStaff, state, today as currentDay } from '../lib/state.js';
import { attempt, button, card, chip, doButton, empty, h, link, meter, note, person, toast } from '../lib/ui.js';
import { greeting, plural } from '../lib/values.js';
import { decisionButtons } from './decisions.js';
import { correctionDialog } from './time.js';

export function clockCard(status, refresh) {
  const running = status.since !== null;
  const book = async (element) => {
    const reply = await attempt(() => act(`/api/attendance/${running ? 'check-out' : 'check-in'}`), { button: element });
    if (!reply) return;
    if (reply.booked) toast(running ? `Checked out at ${reply.at}. Today ${formatMinutes(reply.total)} hours.` : `Checked in at ${reply.at}.`);
    else toast(running ? 'You were not checked in any more.' : `You are already checked in since ${reply.since}.`);
    await refresh();
  };
  return card('Working time', {},
    h('div', { class: 'clock', data: { key: 'clock' } },
      h('p', null, h('strong', { class: 'big' }, running ? `Since ${status.since_text}` : 'Not checked in'), h('span', { class: 'hint' }, `${formatMinutes(status.minutes_today)} hours today`)),
      button(running ? 'Check out' : 'Check in', book, { kind: running ? 'normal' : 'primary' })),
    status.forgotten && note('waiting', h('p', null, `You did not check out on ${formatDate(status.forgotten)}.`), button('Enter the times', () => correctionDialog({ work_date: status.forgotten }, refresh), { small: true })));
}

const waiting = (approvals, refresh) => card(`Waiting for you (${approvals.length})`, { wide: true }, h('ul', { class: 'requests' }, approvals.map((entry) => h('li', null,
  h('div', { class: 'request' },
    person(entry.person, `${entry.title} - ${entry.detail}`, entry.department, `#/people/${entry.employee_id}`),
    entry.note && h('p', { class: 'quote' }, entry.note),
    h('p', { class: 'hint' }, [entry.ref, entry.remaining !== undefined && entry.remaining !== null && `${daysLabel(entry.remaining)} left afterwards`,
      entry.also_away?.length > 0 && `also away: ${entry.also_away.join(', ')}`].filter(Boolean).join(' - '))),
  decisionButtons(entry, refresh)))));

/** What a new company does first; disappears when everything is done. */
async function firstSteps() {
  if (!isAdmin()) return null;
  const year = Number(currentDay().slice(0, 4));
  const [{ employees }, { holidays }, { holidays: later }, whatsapp, { backups }, { templates }] = await Promise.all([
    get('/api/employees?state=all'), get(`/api/holidays?year=${year}`), get(`/api/holidays?year=${year + 1}`), get('/api/whatsapp'), get('/api/backups'), get('/api/templates'),
  ]);
  const steps = [
    [employees.filter((row) => !row.demo).length > 1, 'Add your people', 'One by one or from a table', '#/people'],
    [holidays.length + later.length > 0, 'Enter the public holidays', 'They are not counted as leave', '#/setup?part=holidays'],
    [templates.length > 0, 'Check the lists for joining and leaving', null, '#/checklists?part=templates'],
    [whatsapp.wa_enabled, 'Connect WhatsApp', 'Until then you can try everything in the simulator', '#/whatsapp'],
    [backups.some((entry) => entry.kind === 'manual'), 'Make a backup and keep it on another device', 'Automatic backups stay on this PC', '#/backups'],
  ];
  if (steps.every(([done]) => done)) return null;
  let hidden = false;
  try {
    hidden = localStorage.getItem('peoplenest-steps') === 'hidden';
  } catch { /* shown again next time */ }
  if (hidden) return null;
  const area = card('First steps', { actions: button('Hide', () => {
    try {
      localStorage.setItem('peoplenest-steps', 'hidden');
    } catch { /* only until the page is loaded again */ }
    area.remove();
  }, { kind: 'quiet', small: true }) }, h('ul', { class: 'steps' }, steps.map(([done, title, text, href]) => h('li', { class: done ? 'done' : null },
    chip(done ? 'done' : 'open'), h('div', null, h('a', { href }, title), text && h('small', null, text))))));
  return area;
}

export async function today({ refresh }) {
  const day = currentDay();
  const [status, { approvals }, { balances }, { tasks }, { announcements }, calendar, steps] = await Promise.all([
    get('/api/attendance/status'), get('/api/approvals'), get('/api/leave/balances'), get('/api/tasks'), get('/api/announcements'), get('/api/leave/calendar'), firstSteps(),
  ]);
  const away = calendar.entries.filter((entry) => entry.status === 'approved' && entry.start_date <= day && entry.end_date >= day);
  const holiday = calendar.holidays.find((entry) => entry.date === day);
  const unseen = announcements.filter((entry) => !entry.seen);
  const [firstName] = state.session.user.name.split(' ');
  return {
    title: `${greeting(Number(clockTime(Date.now()).slice(0, 2)))}, ${firstName}`,
    body: [
      h('p', { class: 'lead' }, new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)), holiday && ` - ${holiday.name}`),
      h('div', { class: 'grid' },
        clockCard(status, refresh),
        approvals.length > 0 && waiting(approvals, refresh),
        steps,
        unseen.length > 0 && card('News', { actions: link('All news', '#/news', { kind: 'quiet', small: true }) }, unseen.slice(0, 3).map((entry) => h('article', { class: 'news' },
          h('h3', null, entry.title), h('p', { class: 'text' }, entry.body),
          doButton('Read', () => act(`/api/announcements/${entry.id}/seen`), { after: refresh, small: true })))),
        card('Leave', { actions: link('Request leave', '#/leave?new=1', { kind: 'normal', small: true }) }, balances.length ? balances.map((entry) => h('div', { class: 'balance' },
          h('p', null, h('strong', { class: 'big' }, daysLabel(entry.remaining)), h('span', { class: 'hint' }, `${entry.type} left in ${entry.year}`)),
          meter(entry.remaining, entry.entitled + entry.carried + entry.adjusted, `${daysLabel(entry.remaining)} of ${daysLabel(entry.entitled + entry.carried + entry.adjusted)} left`))) : empty('No leave with a balance is set up.')),
        card(tasks.length ? `Tasks (${tasks.length})` : 'Tasks', { actions: link('All tasks', '#/tasks', { kind: 'quiet', small: true }) }, tasks.length ? h('ul', { class: 'lines' }, tasks.slice(0, 5).map((task) => h('li', null,
          h('span', null, task.title, h('small', null, task.person)), task.overdue ? chip('overdue', `Due ${formatDate(task.due_date)}`, 'bad') : h('span', { class: 'hint' }, formatDate(task.due_date))))) : empty('Nothing to do.')),
        away.length > 0 && card(`Away today (${away.length})`, {}, h('ul', { class: 'lines' }, away.map((entry) => h('li', null, person(entry.person, entry.type, entry.department), h('span', { class: 'hint' }, `until ${formatRange(entry.end_date, entry.end_date)}`))))),
      ),
      !approvals.length && isStaff() && h('p', { class: 'hint' }, `No request is waiting for a decision. ${plural(away.length, 'person', 'people')} away today.`),
    ],
  };
}
