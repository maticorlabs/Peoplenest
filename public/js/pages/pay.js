import { get } from '../lib/api.js';
import { daysLabel, formatDate, formatMinutes, formatMonth } from '../lib/dates.js';
import { money } from '../lib/state.js';
import { button, card, chip, empty, facts, h, table } from '../lib/ui.js';

export async function pay() {
  const { payslips } = await get('/api/payslips');
  return {
    title: 'Pay',
    body: card('Payslips', { wide: true }, payslips.length ? table([
      { label: 'Month', head: true, value: (row) => h('a', { href: `#/pay/${row.id}` }, formatMonth(row.month)) },
      { label: 'Gross', num: true, value: (row) => money(row.gross) },
      { label: 'Deductions', num: true, value: (row) => money(row.deductions) },
      { label: 'Net', num: true, value: (row) => h('strong', null, money(row.net)) },
    ], payslips, { caption: 'My payslips' }) : empty('Your payslips appear here as soon as a payroll with your salary has been approved.')),
  };
}

const lines = (slip, kind, title, total) => {
  const rows = slip.lines.filter((line) => line.kind === kind);
  return h('table', { class: 'sum' }, h('caption', null, title), h('tbody', null, rows.map((line) => h('tr', null,
    h('th', { scope: 'row' }, line.label, line.explanation && h('small', null, line.explanation)), h('td', { class: 'num' }, money(line.amount))))),
  h('tfoot', null, h('tr', { class: 'total' }, h('th', { scope: 'row' }, `Total ${title.toLowerCase()}`), h('td', { class: 'num' }, money(total)))));
};

/** Also used by HR from the payroll. Prints on one page. */
export async function payslip({ params, query }) {
  const slip = await get(`/api/payslips/${encodeURIComponent(params.id)}`);
  return {
    title: `Payslip ${formatMonth(slip.month)}`,
    back: query.run ? `/payroll/${query.run}` : '/pay',
    actions: [button('Print or save as PDF', () => print(), { kind: 'primary' }), slip.status === 'draft' && chip('draft', 'Draft, not visible to the employee')],
    body: h('article', { class: 'card payslip' },
      h('header', { class: 'payslip-head' }, h('div', null, h('strong', null, slip.company), h('p', null, `Payslip ${formatMonth(slip.month)}`)), h('div', null, h('strong', null, slip.name), h('p', null, `Number ${slip.number}`))),
      facts([['Position', slip.position], ['Department', slip.department], ['First day', formatDate(slip.hire_date)], ['Last day', slip.last_day && formatDate(slip.last_day)], ['Bank account', slip.bank_account],
        ['Working days', slip.workdays === slip.month_workdays ? String(slip.workdays) : `${slip.workdays} of ${slip.month_workdays}`], ['Unpaid leave', slip.unpaid_half_days > 0 && daysLabel(slip.unpaid_half_days)], ['Hours worked', slip.worked_minutes > 0 && formatMinutes(slip.worked_minutes)]]),
      lines(slip, 'earning', 'Earnings', slip.gross), lines(slip, 'deduction', 'Deductions', slip.deductions),
      h('p', { class: 'net' }, h('span', null, 'Net pay'), h('strong', null, money(slip.net))), h('p', { class: 'hint' }, slip.notice)),
  };
}
