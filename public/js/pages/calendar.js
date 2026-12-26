import { get, query as search } from '../lib/api.js';
import { addMonths, eachDay, formatMonth, formatRange, monthEnd, monthStart, weekday, weekdayName } from '../lib/dates.js';
import { state, today } from '../lib/state.js';
import { card, chip, empty, h, person, stepper } from '../lib/ui.js';

const PARTS = { am: 'morning', pm: 'afternoon' };
const describe = (entry) => `${entry.person}, ${entry.type ?? 'Away'}, ${formatRange(entry.start_date, entry.end_date)}${entry.start_date === entry.end_date && PARTS[entry.start_part] ? ` (${PARTS[entry.start_part]})` : ''}${entry.status === 'pending' ? ', not decided yet' : ''}`;

/** Who is away: a grid with one row for each person. Phones and screen readers get the list below it. */
export async function calendar({ query }) {
  const month = /^\d{4}-\d{2}$/.test(query.month ?? '') ? query.month : today().slice(0, 7);
  const { entries, holidays } = await get(`/api/leave/calendar${search({ month })}`);
  const days = eachDay(monthStart(month), monthEnd(month));
  const names = new Map(holidays.map((row) => [row.date, row.name]));
  const people = [...entries.reduce((map, entry) => map.set(entry.employee_id, { ...entry, entries: [...(map.get(entry.employee_id)?.entries ?? []), entry] }), new Map()).values()];
  const kind = (date) => [!state.session.working_days.includes(weekday(date)) && 'free', names.has(date) && 'holiday', date === today() && 'now'].filter(Boolean).join(' ');
  const mark = (row, date) => {
    const entry = row.entries.find((one) => one.start_date <= date && one.end_date >= date);
    if (!entry) return null;
    const half = (date === entry.start_date && entry.start_part !== 'full' && entry.start_part) || (date === entry.end_date && entry.end_part !== 'full' && entry.end_part);
    return h('span', { class: ['away', entry.status, half].filter(Boolean).join(' '), title: describe(entry) });
  };
  return {
    title: 'Calendar',
    body: [
      stepper(formatMonth(month), `#/calendar?month=${addMonths(month, -1)}`, `#/calendar?month=${addMonths(month, 1)}`),
      people.length > 0 && card(null, { wide: true }, h('div', { class: 'scroll', 'aria-hidden': 'true' }, h('table', { class: 'month' },
        h('thead', null, h('tr', null, h('th', null, ''), days.map((date) => h('th', { class: kind(date), title: names.get(date) }, h('small', null, weekdayName(date).slice(0, 2)), String(Number(date.slice(8))))))),
        h('tbody', null, people.map((row) => h('tr', null, h('th', null, row.person), days.map((date) => h('td', { class: kind(date) }, mark(row, date)))))))),
      h('p', { class: 'legend' }, h('span', { class: 'away approved' }), ' approved ', h('span', { class: 'away pending' }), ' not decided yet ', h('span', { class: 'sample' }), ' no working day or holiday')),
      card('In this month', { wide: true }, holidays.length > 0 && h('ul', { class: 'lines' }, holidays.map((row) => h('li', null, h('span', null, formatRange(row.date, row.date)), chip('holiday', row.name, 'neutral')))),
        entries.length ? h('ul', { class: 'lines' }, entries.map((entry) => h('li', null, person(entry.person, [entry.type ?? 'Away', entry.start_date === entry.end_date && PARTS[entry.start_part]].filter(Boolean).join(', '), entry.department), h('span', null, formatRange(entry.start_date, entry.end_date)), entry.status === 'pending' && chip('pending')))) : empty('Nobody is away in this month.')),
    ],
  };
}
