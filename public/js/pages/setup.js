import { del, get, patch, post, query as search } from '../lib/api.js';
import { formatDate, isDate, weekdayName } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { today } from '../lib/state.js';
import { button, card, chip, empty, h, riskyButton, stepper, table, tabs } from '../lib/ui.js';
import { showValue } from '../lib/values.js';

const days = (value) => showValue({ type: 'days' }, value);
const typeDialog = (type, after) => formDialog(type ? `Change ${type.name}` : 'New kind of leave', [
  { name: 'name', label: 'Name', value: type?.name, max: 60 }, { name: 'paid', label: 'Paid', type: 'check', value: type?.paid ?? true, help: 'Unpaid leave reduces the salary in the payroll.' },
  { name: 'tracks_balance', label: 'Has a yearly balance', type: 'check', value: type?.tracks_balance ?? false }, { name: 'entitlement', label: 'Days a year', type: 'days', value: type?.entitlement ?? 0, half: true, visible: (values) => values.tracks_balance, help: 'Whoever joins during the year gets a part.' },
  { name: 'carry_max', label: 'Carried over to the next year, at most', type: 'days', value: type?.carry_max ?? 0, half: true, visible: (values) => values.tracks_balance }, type && { name: 'active', label: 'Can be requested', type: 'check', value: type.active },
], { success: 'Saved.', after, onSubmit: (values) => (type ? patch(`/api/leave/types/${type.id}`, values) : post('/api/leave/types', values)) });

/** 25.12.2026 Christmas Day, or 2026-12-25;Christmas Day */
export function readHolidays(text) {
  const holidays = [];
  for (const [index, line] of text.split(/\r\n|\r|\n/).entries()) {
    if (!line.trim()) continue;
    const match = /^\s*(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4}))[\s;,:-]+(.+)$/.exec(line);
    const date = match && (match[1] ? `${match[1]}-${match[2]}-${match[3]}` : `${match[6]}-${match[5].padStart(2, '0')}-${match[4].padStart(2, '0')}`);
    if (!match || !isDate(date)) return { error: `Line ${index + 1} is not clear. Please write for example: 2026-12-25 Christmas Day` };
    holidays.push({ date, name: match[7].trim() });
  }
  return holidays.length ? { value: holidays } : { error: 'Please enter at least one holiday.' };
}
const holidayDialog = (after) => formDialog('Enter holidays', [{ name: 'text', label: 'One holiday in each line', type: 'textarea', rows: 10, placeholder: '2026-12-25 Christmas Day\n2026-12-26 Boxing Day' }], {
  intro: 'Holidays are no working days: they are not counted as leave and no time is expected. Present requests are calculated anew.', success: 'The holidays are saved.', after,
  onSubmit: ({ text }) => {
    const { value, error } = readHolidays(text);
    if (error) throw Object.assign(new Error(error), { code: 'invalid', fields: { text: error } });
    return post('/api/holidays', { holidays: value });
  },
});

export async function setup({ query, refresh }) {
  const part = query.part === 'holidays' ? 'holidays' : 'leave';
  const bar = tabs([['leave', 'Kinds of leave', '#/setup'], ['holidays', 'Holidays', '#/setup?part=holidays']], part, 'Parts of the set-up');
  if (part === 'holidays') {
    const year = /^\d{4}$/.test(query.year ?? '') ? Number(query.year) : Number(today().slice(0, 4));
    const { holidays } = await get(`/api/holidays${search({ year })}`);
    return {
      title: 'Set-up', actions: button('Enter holidays', () => holidayDialog(refresh), { kind: 'primary', symbol: 'plus' }),
      body: [bar, stepper(String(year), `#/setup?part=holidays&year=${year - 1}`, `#/setup?part=holidays&year=${year + 1}`), card(null, { wide: true }, holidays.length ? h('ul', { class: 'lines' }, holidays.map((row) => h('li', null, h('span', null, row.name, h('small', null, `${weekdayName(row.date)}, ${formatDate(row.date)}`)),
        riskyButton('Delete', { title: 'Delete the holiday', text: `${row.name}, ${formatDate(row.date)}. The day is a working day again and requests are calculated anew.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/holidays/${row.id}`), 'aria-label': `Delete ${row.name}` })))) : empty(`No holidays are entered for ${year}. Peoplenest does not know the holidays of your region.`))],
    };
  }
  const { types } = await get('/api/leave/types');
  return {
    title: 'Set-up', actions: button('New kind of leave', () => typeDialog(null, refresh), { kind: 'primary', symbol: 'plus' }),
    body: [bar, card(null, { wide: true }, table([
      { label: 'Name', head: true, value: (row) => row.name }, { label: 'Pay', value: (row) => (row.paid ? 'Paid' : 'Unpaid') }, { label: 'Days a year', num: true, value: (row) => (row.tracks_balance ? days(row.entitlement) : '') }, { label: 'Carried over', num: true, value: (row) => (row.tracks_balance ? `at most ${days(row.carry_max)}` : '') },
      { label: 'State', value: (row) => (row.active ? chip('active', 'Offered') : chip('inactive', 'Not offered')) }, { label: 'Action', action: true, value: (row) => button('Change', () => typeDialog(row, refresh), { small: true, kind: 'quiet', 'aria-label': `Change ${row.name}` }) },
    ], types, { caption: 'Kinds of leave' }))],
  };
}
