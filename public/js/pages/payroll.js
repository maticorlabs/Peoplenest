import { act, del, get, patch, post } from '../lib/api.js';
import { addMonths, formatDate, formatMonth } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { me, moment, money, today, isAdmin } from '../lib/state.js';
import { attempt, button, card, chip, confirmation, empty, figure, h, link, note, riskyButton, table, tabs, toast } from '../lib/ui.js';
import { plural } from '../lib/values.js';
import { componentValue, isPercent } from './person.js';

const CALC = [['fixed', 'Fixed amount a month'], ['percent_base', 'Percent of the base salary'], ['percent_gross', 'Percent of the gross pay (deductions only)'], ['overtime_hour', 'Amount per overtime hour (additions only)']];
const payTabs = (part) => tabs([['runs', 'Payrolls', '#/payroll'], ['components', 'Additions and deductions', '#/payroll?part=components']], part, 'Parts of payroll');

export async function payroll({ query, refresh }) {
  if (query.part === 'components') return components(refresh);
  const { runs } = await get('/api/payroll/runs');
  const last = addMonths(today().slice(0, 7), -1);
  const create = () => formDialog('New payroll', [{ name: 'month', label: 'Month', type: 'month', value: runs.some((run) => run.month === last) ? today().slice(0, 7) : last }], {
    intro: 'Salaries, working times, leave and additions of the month are put together as a draft. Nobody but HR sees it before the approval.', submit: 'Calculate', onSubmit: (values) => post('/api/payroll/runs', values), after: ({ id }) => { location.hash = `/payroll/${id}`; },
  });
  return {
    title: 'Payroll',
    actions: button('New payroll', create, { kind: 'primary', symbol: 'plus' }),
    body: [payTabs('runs'), card(null, { wide: true }, table([
      { label: 'Month', head: true, value: (run) => h('a', { href: `#/payroll/${run.id}` }, formatMonth(run.month)) }, { label: 'State', value: (run) => chip(run.status) }, { label: 'People', num: true, value: (run) => String(run.people) },
      { label: 'Gross', num: true, value: (run) => money(run.gross) }, { label: 'Net', num: true, value: (run) => money(run.net) },
    ], runs, { caption: 'Payrolls', empty: 'No payroll yet. Before the first one, enter the salaries on the pages of the people.' }))],
  };
}

async function components(refresh) {
  const { components: rows } = await get('/api/components');
  const edit = (row) => formDialog(row ? `Change ${row.name}` : 'New addition or deduction', [
    { name: 'name', label: 'Name on the payslip', value: row?.name, max: 60 }, { name: 'kind', label: 'Kind', type: 'select', options: [['earning', 'Addition'], ['deduction', 'Deduction']], value: row?.kind ?? 'deduction', half: true },
    { name: 'calc', label: 'Calculated as', type: 'select', options: CALC, value: row?.calc ?? 'fixed', half: true },
    { name: 'amount', label: 'Amount', type: 'money', value: row && !isPercent(row.calc) ? row.value : null, visible: (values) => !isPercent(values.calc) }, { name: 'percent', label: 'Percentage', type: 'percent', value: row && isPercent(row.calc) ? row.value : null, visible: (values) => isPercent(values.calc) },
    { name: 'prorate', label: 'Reduce it when somebody joins, leaves or takes unpaid leave in the month', type: 'check', value: row?.prorate, visible: (values) => values.calc === 'fixed' }, row && { name: 'active', label: 'Offered for new assignments and used in new payrolls', type: 'check', value: row.active },
  ], { success: 'Saved.', after: refresh, onSubmit: ({ amount, percent, ...values }) => {
    const data = { ...values, value: isPercent(values.calc) ? percent : amount };
    return row ? patch(`/api/components/${row.id}`, data) : post('/api/components', data);
  } });
  return {
    title: 'Payroll', actions: button('New addition or deduction', () => edit(null), { kind: 'primary', symbol: 'plus' }),
    body: [payTabs('components'), card(null, { wide: true }, table([
      { label: 'Name', head: true, value: (row) => row.name }, { label: 'Kind', value: (row) => (row.kind === 'earning' ? 'Addition' : 'Deduction') }, { label: 'Value', value: (row) => componentValue(row) }, { label: 'People', num: true, value: (row) => String(row.people) },
      { label: 'State', value: (row) => (row.active ? chip('active', 'Used') : chip('inactive', 'Not used')) }, { label: 'Action', action: true, value: (row) => button('Change', () => edit(row), { small: true, kind: 'quiet', 'aria-label': `Change ${row.name}` }) },
    ], rows, { caption: 'Additions and deductions', empty: 'None yet, for example a travel allowance or the pension contribution. Assign them on the page of the person.' })), note('waiting', h('p', null, 'Peoplenest calculates only what you enter here. It does not know taxes and contributions of your country.'))],
  };
}

export async function run({ params, refresh }) {
  const data = await get(`/api/payroll/runs/${encodeURIComponent(params.id)}`);
  const draft = data.status === 'draft';
  const month = formatMonth(data.month);
  const path = `/api/payroll/runs/${data.id}`;
  const problems = data.payslips.filter((slip) => slip.warnings.length);
  const sum = (key) => data.payslips.reduce((total, slip) => total + slip[key], 0);
  const name = (id) => data.payslips.find((slip) => slip.employee_id === id)?.name ?? '';
  const approve = async (element) => {
    if (!(await confirmation(`Approve ${month}`, [`${plural(data.payslips.length, 'payslip')}, ${money(sum('net'))} net in total.`, 'After the approval everybody can see the own payslip. Times, unpaid leave and salaries of this month are locked. This cannot be undone.', problems.length > 0 && h('strong', null, `${plural(problems.length, 'person has', 'people have')} a warning.`)], 'Approve', { danger: false }))) return;
    const reply = await attempt(() => act(`${path}/approve`), { button: element });
    if (!reply) return;
    toast(reply.approved ? `${month} is approved.` : reply.message, reply.approved ? 'good' : 'bad');
    await refresh();
  };
  const extra = () => formDialog('Single addition or deduction', [
    { name: 'employee_id', label: 'For whom?', type: 'select', options: data.payslips.filter((slip) => isAdmin() || slip.employee_id !== me()).map((slip) => [slip.employee_id, slip.name]), choose: true }, { name: 'label', label: 'Name on the payslip', max: 80 },
    { name: 'kind', label: 'Kind', type: 'select', options: [['earning', 'Addition'], ['deduction', 'Deduction']], value: 'earning', half: true }, { name: 'amount', label: 'Amount', type: 'money', half: true },
  ], { intro: `Only for ${month}, for example a bonus or an advance.`, submit: 'Add', success: 'Added.', after: refresh, onSubmit: (values) => post(`${path}/extras`, values) });
  return {
    title: `Payroll ${month}`, back: '/payroll',
    actions: [chip(data.status), draft && data.approvable && button('Approve', approve, { kind: 'primary' }), draft && button('Calculate again', async (element) => {
      const reply = await attempt(() => act(`${path}/calculate`), { button: element, success: (result) => (result.changed ? 'The figures have changed.' : 'Nothing has changed.') });
      if (reply) await refresh();
    }), draft && data.payslips.length > 0 && button('Single addition or deduction', extra, { symbol: 'plus' }), link('Table for the bank or tax adviser', `${path}/csv`, { kind: 'quiet', symbol: 'download' }),
    draft && riskyButton('Delete the draft', { title: 'Delete the draft', text: `The draft of ${month} and its single additions are deleted.`, confirm: 'Delete', success: 'Deleted.', work: () => del(path), after: () => { location.hash = '/payroll'; } })],
    body: [
      draft && !data.approvable && note('waiting', h('p', null, `Can be approved from ${formatDate(data.approvable_from)}, because times and leave can still change until then.`)),
      data.approved_at && h('p', { class: 'lead' }, `Approved by ${data.approved_by_name ?? 'a former colleague'}, ${moment(data.approved_at)}`),
      h('div', { class: 'figures' }, figure(String(data.payslips.length), 'payslips'), figure(money(sum('gross')), 'gross'), figure(money(sum('deductions')), 'deductions'), figure(money(sum('net')), 'net')),
      data.without_salary.length > 0 && note('waiting', h('div', null, h('p', null, 'Without a salary and therefore not included:'), h('ul', null, data.without_salary.map((row) => h('li', null, h('a', { href: `#/people/${row.id}?part=pay` }, row.name)))))),
      card('Payslips', { wide: true }, table([
        { label: 'Person', head: true, value: (slip) => [h('a', { href: `#/pay/${slip.id}?run=${data.id}` }, slip.name), slip.warnings.map((warning) => h('small', { class: warning.blocks ? 'error' : 'warn' }, warning.text))] },
        { label: 'Gross', num: true, value: (slip) => money(slip.gross) }, { label: 'Deductions', num: true, value: (slip) => money(slip.deductions) }, { label: 'Net', num: true, value: (slip) => h('strong', null, money(slip.net)) },
      ], data.payslips, { caption: `Payslips ${month}`, empty: 'No payslips. Please enter salaries on the pages of the people and calculate again.', foot: { Person: 'Total', Gross: money(sum('gross')), Deductions: money(sum('deductions')), Net: money(sum('net')) } })),
      data.extras.length > 0 && card('Single additions and deductions', { wide: true }, h('ul', { class: 'lines' }, data.extras.map((row) => h('li', null, h('span', null, row.label, h('small', null, name(row.employee_id))), h('span', { class: 'actions' }, h('span', { class: 'num' }, `${row.kind === 'deduction' ? '-' : '+'} ${money(row.amount)}`),
        draft && riskyButton('Remove', { title: 'Remove the line', text: `${row.label} for ${name(row.employee_id)}.`, small: true, success: 'Removed.', after: refresh, work: () => del(`/api/payroll/extras/${row.id}`), 'aria-label': `Remove ${row.label}` })))))),
      h('p', { class: 'hint' }, data.notice),
    ],
  };
}
