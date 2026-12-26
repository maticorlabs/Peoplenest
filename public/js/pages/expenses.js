import { act, get, post, query as search, upload } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { isStaff, me, moment, money, today } from '../lib/state.js';
import { attempt, button, card, chip, doButton, empty, facts, h, icon, riskyButton, table, tabs, toast } from '../lib/ui.js';
import { fileSize } from '../lib/values.js';
import { decisionButtons } from './decisions.js';

const RECEIPTS = '.pdf,.png,.jpg,.jpeg,image/png,image/jpeg,application/pdf';

async function newExpense(categories, after) {
  await formDialog('New expense', [
    { name: 'spent_on', label: 'Date', type: 'date', value: today(), half: true },
    { name: 'amount', label: 'Amount', type: 'money', half: true },
    { name: 'category', label: 'Category', type: 'select', options: Object.entries(categories), choose: true },
    { name: 'description', label: 'What was it for?', max: 200 },
    { name: 'receipt', label: 'Receipt', type: 'file', accept: RECEIPTS, optional: true, help: 'Photo or PDF, up to 10 MB.' },
  ], {
    submit: 'Send for approval',
    onSubmit: async ({ receipt, ...values }) => {
      const { id } = await post('/api/expenses', values);
      if (!receipt) return true;
      // The expense exists now; a refused receipt can be added again on its page.
      try {
        await upload(`/api/expenses/${id}/receipts${search({ name: receipt.name })}`, receipt);
        return true;
      } catch (error) {
        toast(`The expense was sent, but the receipt was not accepted: ${error.message}`, 'bad');
        location.hash = `/expenses/${id}`;
        return false;
      }
    },
    after: async (complete) => {
      if (!complete) return;
      toast('Your expense was sent.');
      await after();
    },
  });
}

export async function expenses({ query, refresh }) {
  const all = query.scope === 'all' && isStaff();
  const { categories, expenses: rows } = await get(`/api/expenses${search({ scope: all ? 'all' : null, status: all ? query.status : null })}`);
  const open = rows.filter((row) => row.status === 'approved');
  return {
    title: 'Expenses',
    actions: button('New expense', () => newExpense(categories, refresh), { kind: 'primary', symbol: 'plus' }),
    body: [
      isStaff() && tabs([['mine', 'My expenses', '#/expenses'], ['all', 'All', '#/expenses?scope=all'], ['approved', 'To be paid', '#/expenses?scope=all&status=approved']], all ? query.status ?? 'all' : 'mine', 'Which expenses'),
      card(null, { wide: true }, table([
        { label: 'Expense', head: true, value: (row) => [h('a', { href: `#/expenses/${row.id}` }, row.description), h('small', null, `${row.ref} - ${row.category_name}${all ? ` - ${row.person}` : ''}`)] },
        { label: 'Date', date: true, value: (row) => formatDate(row.spent_on) },
        { label: 'Amount', num: true, value: (row) => money(row.amount) },
        { label: 'State', value: (row) => [chip(row.status), row.decision_note && h('small', null, `"${row.decision_note}"`)] },
        { label: 'Action', action: true, value: (row) => all && row.may_mark_paid && doButton('Mark as paid', () => act(`/api/expenses/${row.id}/paid`), { small: true, after: refresh, success: `${row.ref} is marked as paid.`, 'aria-label': `Mark ${row.ref} as paid` }) },
      ], rows, {
        caption: 'Expenses', empty: all ? 'No expenses here.' : 'You have no expenses yet. Send a photo of the receipt right after paying.',
        foot: all && query.status === 'approved' ? { Expense: 'Total', Amount: money(open.reduce((sum, row) => sum + row.amount, 0)) } : null,
      })),
    ],
  };
}

export async function expense({ params, refresh }) {
  const [row, { approvals }] = await Promise.all([get(`/api/expenses/${encodeURIComponent(params.id)}`), get('/api/approvals')]);
  const own = row.employee_id === me();
  const waiting = approvals.find((entry) => entry.ref === row.ref);
  const add = (event) => {
    const [file] = event.target.files;
    if (file) attempt(() => upload(`/api/expenses/${row.id}/receipts${search({ name: file.name })}`, file), { success: 'The receipt is saved.' }).then((done) => done && refresh());
  };
  return {
    title: `Expense ${row.ref}`, back: '/expenses',
    body: h('div', { class: 'grid' },
      card(row.description, { actions: chip(row.status) }, h('p', null, h('strong', { class: 'big' }, money(row.amount))),
        facts([['Person', !own && row.person], ['Date', formatDate(row.spent_on)], ['Category', row.category_name], ['Sent', moment(row.created_at)], ['Decided', row.decided_at && `${moment(row.decided_at)} by ${row.decided_by_name}`], ['Reason', row.decision_note], ['Paid', row.paid_at && moment(row.paid_at)]]),
        waiting && decisionButtons(waiting, refresh),
        own && row.status === 'pending' && riskyButton('Withdraw', { title: 'Withdraw the expense', text: 'The request is removed from the list of your manager.', confirm: 'Withdraw', work: () => act(`/api/expenses/${row.id}/cancel`), success: 'The expense is withdrawn.', after: refresh })),
      card('Receipts', {}, row.receipts.length ? h('ul', { class: 'lines' }, row.receipts.map((file) => h('li', null, h('a', { href: `/api/documents/${file.id}`, class: 'file' }, icon('file'), file.name), h('span', { class: 'hint' }, fileSize(file.size))))) : empty('No receipt yet.'),
        own && row.status === 'pending' && h('label', { class: 'button normal upload' }, icon('plus'), h('span', null, 'Add a receipt'), h('input', { type: 'file', accept: RECEIPTS, onchange: add })))),
  };
}
