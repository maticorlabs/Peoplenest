import { get, post, query as search } from '../lib/api.js';
import { daysLabel, formatHalfDays } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { moment } from '../lib/state.js';
import { attempt, button, card, chip, confirmation, empty, fill, h, link, meter, stepper, table } from '../lib/ui.js';

const FIRST = [['full', 'The whole day'], ['pm', 'Only the afternoon']];
const LAST = [['full', 'The whole day'], ['am', 'Only the morning']];
const SINGLE = [['full', 'The whole day'], ['am', 'Only the morning'], ['pm', 'Only the afternoon']];

/** For the own request and, with `employeeId`, for HR entering leave for somebody. */
export async function requestDialog(after, employeeId = null) {
  const types = (await get('/api/leave/types')).types.filter((type) => type.active);
  const result = h('p', { class: 'preview', 'aria-live': 'polite' }, 'Choose the dates to see how many days are needed.');
  let turn = 0;
  let timer = null;
  const body = (values) => ({
    type_id: values.type_id, start_date: values.start_date, end_date: values.end_date ?? values.start_date,
    ...(!values.end_date || values.end_date === values.start_date ? { start_part: values.part, end_part: values.part } : { start_part: values.start_part, end_part: values.end_part }),
    ...(employeeId ? { employee_id: employeeId } : {}),
  });
  const several = (values) => Boolean(values.end_date && values.start_date && values.end_date !== values.start_date);
  const live = (values) => {
    const mine = ++turn;
    clearTimeout(timer);
    if (!values.type_id || !values.start_date) return;
    timer = setTimeout(async () => {
      let text;
      let bad = false;
      try {
        const reply = await post('/api/leave/preview', body(values));
        const short = reply.balance_after.find((entry) => entry.remaining < 0);
        bad = Boolean(short);
        text = [h('strong', null, `${daysLabel(reply.half_days)} needed. `), reply.balance_after.map((entry) => `${entry.year}: ${daysLabel(entry.remaining)} left afterwards. `), short && 'The balance is not sufficient.'];
      } catch (error) {
        bad = true;
        text = Object.values(error.fields ?? {}).join(' ') || error.message;
      }
      if (mine !== turn) return;
      result.className = `preview${bad ? ' bad' : ''}`;
      fill(result, text);
    }, 250);
  };
  return formDialog(employeeId ? 'Enter leave' : 'Request leave', [
    { name: 'type_id', label: 'Kind of leave', type: 'select', options: types.map((type) => [type.id, type.paid ? type.name : `${type.name} (unpaid)`]), value: types[0]?.id },
    { name: 'start_date', label: 'First day', type: 'date', half: true },
    { name: 'end_date', label: 'Last day', type: 'date', half: true, optional: true, help: 'Empty for one day.' },
    { name: 'part', label: 'How much of the day', type: 'select', options: SINGLE, value: 'full', visible: (values) => !several(values) },
    { name: 'start_part', label: 'On the first day', type: 'select', options: FIRST, value: 'full', half: true, visible: several },
    { name: 'end_part', label: 'On the last day', type: 'select', options: LAST, value: 'full', half: true, visible: several },
    { name: 'note', label: 'Note', type: 'textarea', rows: 2, max: 500, optional: true },
  ], {
    submit: employeeId ? 'Enter as approved' : 'Send request', live, extra: result, after,
    success: employeeId ? 'The leave is entered and approved.' : 'Your request was sent.',
    onSubmit: (values) => post('/api/leave/requests', { ...body(values), note: values.note }),
  });
}

/** The way from the entitlement to the rest. */
const calculation = (entry) => h('table', { class: 'sum' }, h('tbody', null, [
  ['Entitlement', entry.entitled], entry.carried && ['Carried over from last year', entry.carried], entry.adjusted && ['Corrections by HR', entry.adjusted],
  ['Approved', -entry.approved], entry.pending && ['Waiting for a decision', -entry.pending],
].filter(Boolean).map(([label, value]) => h('tr', null, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, `${value > 0 ? '' : value < 0 ? '-' : ''}${formatHalfDays(Math.abs(value))}`))),
h('tr', { class: 'total' }, h('th', { scope: 'row' }, 'Left'), h('td', { class: 'num' }, formatHalfDays(entry.remaining)))));

export const balanceCards = (balances) => balances.map((entry) => {
  const all = entry.entitled + entry.carried + entry.adjusted;
  return card(`${entry.type} ${entry.year}`, {}, h('p', null, h('strong', { class: 'big' }, daysLabel(entry.remaining)), h('span', { class: 'hint' }, 'left')),
    meter(entry.remaining, all, `${daysLabel(entry.remaining)} of ${daysLabel(all)} left`), h('details', null, h('summary', null, 'How is this calculated?'), calculation(entry)));
});

export const requestTable = (requests, refresh, { own = true } = {}) => table([
  { label: 'Period', head: true, value: (row) => [h('strong', null, row.period), h('small', null, `${row.ref} - ${row.type}`)] },
  { label: 'State', value: (row) => [chip(row.status), row.decided_by_name && h('small', null, `by ${row.decided_by_name}`), row.decision_note && h('small', null, `"${row.decision_note}"`)] },
  { label: 'Note', value: (row) => row.note ?? '' },
  { label: 'Requested', date: true, value: (row) => moment(row.created_at) },
  { label: 'Action', action: true, value: (row) => row.can_cancel && button(row.status === 'pending' && own ? 'Withdraw' : 'Cancel', async (element) => {
    if (!(await confirmation('Cancel leave', `${row.type}, ${row.period}. The days are free again afterwards.`, 'Cancel this leave'))) return;
    if (await attempt(() => post(`/api/leave/requests/${row.id}/cancel`), { button: element, success: 'The leave is cancelled.' })) await refresh();
  }, { kind: 'quiet', small: true, 'aria-label': `Cancel ${row.ref}` }) },
], requests, { caption: 'Leave requests', empty: 'No leave has been requested in this year.' });

export const adjustmentList = (adjustments) => adjustments.length > 0 && card('Corrections of the balance', {}, h('ul', { class: 'lines' }, adjustments.map((entry) => h('li', null,
  h('span', null, entry.reason, h('small', null, `${entry.type} ${entry.year}, ${moment(entry.created_at)}`)), h('strong', { class: 'num' }, `${entry.half_days > 0 ? '+' : '-'}${formatHalfDays(Math.abs(entry.half_days))}`)))));

export async function leave({ query, refresh }) {
  const { year, current_year: current, first_year: first, balances, adjustments } = await get(`/api/leave/balances${search({ year: query.year })}`);
  const { requests } = await get(`/api/leave/requests?year=${year}`);
  if (query.new) {
    history.replaceState(null, '', '#/leave');
    queueMicrotask(() => requestDialog(refresh));
  }
  return {
    title: 'Leave',
    actions: [button('Request leave', () => requestDialog(refresh), { kind: 'primary', symbol: 'plus' }), link('Who is away', '#/calendar', { kind: 'normal', symbol: 'calendar' })],
    body: [
      stepper(`Leave year ${year}`, year > first ? `#/leave?year=${year - 1}` : null, year <= current ? `#/leave?year=${year + 1}` : null),
      h('div', { class: 'grid' }, balances.length ? balanceCards(balances) : card('Balance', {}, empty('No leave with a balance is set up.')), adjustmentList(adjustments)),
      card('Requests', { wide: true }, requestTable(requests, refresh)),
    ],
  };
}
