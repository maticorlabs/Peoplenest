import { del, get, post, query as search } from '../lib/api.js';
import { addMonths, formatDate, formatMinutes, formatMonth, weekdayName } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { hasTeam, isStaff, today } from '../lib/state.js';
import { button, card, chip, doButton, empty, figure, h, note, person, riskyButton, stepper, table } from '../lib/ui.js';
import { clockCard } from './today.js';

/** Missing or wrong times. For others only HR, and then it is valid at once. */
export const correctionDialog = ({ work_date: date, entry = null, employee_id: employeeId = null }, after) => formDialog(entry ? 'Correct the time' : 'Enter a missing time', [
  { name: 'work_date', label: 'Day', type: 'date', value: date },
  { name: 'check_in', label: 'From', type: 'time', value: entry?.from, half: true },
  { name: 'check_out', label: 'To', type: 'time', value: entry?.to, half: true, help: 'A time before the beginning means the next morning.' },
  { name: 'reason', label: 'Reason', max: 300 },
], {
  submit: employeeId ? 'Save' : 'Send for approval', after, success: employeeId ? 'The time is entered.' : 'Your correction was sent for approval.',
  onSubmit: (values) => post('/api/attendance/corrections', { ...values, ...(entry ? { attendance_id: entry.id } : {}), ...(employeeId ? { employee_id: employeeId } : {}) }),
});

const dayState = (day) => {
  if (day.open) return chip('open', day.entries.some((entry) => entry.state === 'forgotten') ? 'No check-out' : 'Running', day.entries.some((entry) => entry.state === 'forgotten') ? 'bad' : 'good');
  if (day.missing) return chip('missing', 'No entry', 'bad');
  if (day.holiday) return chip('holiday', day.holiday, 'neutral');
  if (day.leave.length) return day.leave.map((entry) => chip('leave', entry.half_days === 2 ? entry.type : `${entry.type}, half`, 'neutral'));
  return '';
};

/** The month of one person; also part of the person page. */
export function monthView(data, { base, refresh, employeeId = null, canCorrect = true, canDelete = false }) {
  const { totals } = data;
  const change = canCorrect && !data.locked;
  const shown = data.days.filter((day) => day.employed && day.date <= today() && (day.workday || day.entries.length || day.holiday)).reverse();
  return [
    stepper(formatMonth(data.month), `${base}month=${addMonths(data.month, -1)}`, data.month < today().slice(0, 7) ? `${base}month=${addMonths(data.month, 1)}` : null),
    h('div', { class: 'figures' }, figure(formatMinutes(totals.worked), 'hours worked'), figure(formatMinutes(totals.planned_until_today), 'hours planned until today'),
      figure(`${totals.balance > 0 ? '+' : ''}${formatMinutes(totals.balance)}`, 'difference', totals.balance < 0 ? 'bad' : 'good'), totals.missing > 0 && figure(String(totals.missing), 'days without entry', 'bad')),
    data.locked && note('waiting', h('p', null, 'The payroll of this month is approved. Times cannot be changed any more.')),
    data.corrections.length > 0 && card('Corrections', { wide: true }, h('ul', { class: 'lines' }, data.corrections.map((row) => h('li', null,
      h('span', null, row.period, h('small', null, `${row.ref} - ${row.reason}${row.decision_note ? ` - answer: ${row.decision_note}` : ''}`)),
      h('span', { class: 'actions' }, chip(row.status), row.status === 'pending' && !employeeId && doButton('Withdraw', () => post(`/api/attendance/corrections/${row.id}/cancel`), { kind: 'quiet', small: true, after: refresh, success: 'The correction is withdrawn.', 'aria-label': `Withdraw ${row.ref}` })))))),
    card('Days', { wide: true, actions: change && button('Enter a missing time', () => correctionDialog({ work_date: today(), employee_id: employeeId }, refresh), { small: true, symbol: 'plus' }) }, table([
      { label: 'Day', head: true, date: true, value: (day) => [h('strong', null, `${weekdayName(day.date)}, ${formatDate(day.date)}`)] },
      { label: 'Times', value: (day) => day.entries.map((entry) => h('span', { class: 'span' }, `${entry.from} - ${entry.to ?? 'open'}`,
        change && entry.state !== 'running' && button('Correct', () => correctionDialog({ work_date: day.date, entry, employee_id: employeeId }, refresh), { kind: 'quiet', small: true, 'aria-label': `Correct ${entry.from} on ${formatDate(day.date)}` }),
        canDelete && !data.locked && riskyButton('Delete', { title: 'Delete the entry', text: `${formatDate(day.date)}, ${entry.from} to ${entry.to ?? 'open'}. This cannot be undone.`, small: true, success: 'The entry is deleted.', after: refresh,
          work: () => del(`/api/attendance/${entry.id}`), 'aria-label': `Delete ${entry.from} on ${formatDate(day.date)}` }))) },
      { label: 'Worked', num: true, value: (day) => (day.worked ? formatMinutes(day.worked) : '') },
      { label: 'Planned', num: true, value: (day) => (day.planned ? formatMinutes(day.planned) : '') },
      { label: 'State', value: (day) => [dayState(day), change && day.missing && button('Enter', () => correctionDialog({ work_date: day.date, employee_id: employeeId }, refresh), { small: true, kind: 'quiet', 'aria-label': `Enter the times of ${formatDate(day.date)}` })] },
    ], shown, { caption: `Working times ${formatMonth(data.month)}`, empty: 'No working day in this month yet.', foot: { Day: 'Total', Worked: formatMinutes(totals.worked), Planned: formatMinutes(totals.planned_until_today) } })),
  ];
}

export async function time({ query, refresh }) {
  const team = isStaff() || hasTeam();
  const [data, status, now] = await Promise.all([
    get(`/api/attendance/month${search({ month: query.month })}`), get('/api/attendance/status'), team ? get('/api/attendance/today') : null,
  ]);
  const people = now?.people ?? [];
  const present = people.filter((row) => row.since);
  return {
    title: 'Time',
    body: [
      h('div', { class: 'grid' }, clockCard(status, refresh), team && card(`At work now (${present.length} of ${people.length})`, {}, people.length ? h('details', { open: people.length <= 8 }, h('summary', null, 'Show everybody'),
        h('ul', { class: 'lines' }, [...present, ...people.filter((row) => !row.since)].map((row) => h('li', null, person(row.person, null, row.department, `#/people/${row.employee_id}?part=time`),
          row.since ? chip('active', `since ${row.since}`) : h('span', { class: 'hint' }, row.until ? `until ${row.until}` : 'not checked in'))))) : empty('Nobody reports to you.'))),
      monthView(data, { base: '#/time?', refresh, employeeId: null }),
    ],
  };
}
