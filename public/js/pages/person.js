import { del, get, patch, post, query as search, upload } from '../lib/api.js';
import { formatDate, formatMinutes } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { isAdmin, isStaff, me, moment, money, today } from '../lib/state.js';
import { attempt, button, card, chip, dialog, empty, facts, h, icon, note, riskyButton, table, tabs, tile, toast } from '../lib/ui.js';
import { fileSize, showValue } from '../lib/values.js';
import { goalList, reviewCard } from './development.js';
import { adjustmentList, balanceCards, requestDialog, requestTable } from './leave.js';
import { EMPLOYMENT, fullName, lists, personOptions } from './people.js';
import { taskDialog, taskList } from './tasks.js';
import { monthView } from './time.js';

const ROLES = { employee: 'Employee', hr: 'HR', admin: 'Administrator' };
export const roleName = (role) => ROLES[role];

// --- Overview -----------------------------------------------------------------------------
const personal = (row, refresh) => () => formDialog('Personal details', [
  { name: 'first_name', label: 'First name', max: 80, half: true }, { name: 'last_name', label: 'Last name', max: 80, half: true },
  { name: 'number', label: 'Number', max: 20, half: true }, { name: 'birth_date', label: 'Date of birth', type: 'date', optional: true, half: true },
  { name: 'work_email', label: 'Work e-mail', type: 'email', optional: true, half: true }, { name: 'personal_email', label: 'Private e-mail', type: 'email', optional: true, half: true },
  { name: 'phone', label: 'Phone', type: 'tel', optional: true, half: true }, { name: 'national_id', label: 'Tax or insurance number', max: 60, optional: true, half: true },
  { name: 'address', label: 'Address', type: 'textarea', max: 300, rows: 3, optional: true },
  { name: 'emergency_name', label: 'Emergency contact', max: 120, optional: true, half: true }, { name: 'emergency_phone', label: 'Phone of the contact', type: 'tel', optional: true, half: true },
  { name: 'bank_account', label: 'Bank account', max: 60, optional: true },
].map((field) => ({ ...field, value: row[field.name] })), { wide: true, success: 'Saved.', after: refresh, onSubmit: (values) => patch(`/api/employees/${row.id}`, values) });

const overview = (row, refresh) => h('div', { class: 'grid' },
  card('Contact', { actions: isStaff() && button('Change', personal(row, refresh), { small: true }) }, facts([
    ['Work e-mail', row.work_email && h('a', { href: `mailto:${row.work_email}` }, row.work_email)], ['Phone', row.phone && h('a', { href: `tel:${row.phone.replace(/[^\d+]/g, '')}` }, row.phone)], ['Private e-mail', row.personal_email], ['Address', row.address],
    ['Emergency contact', [row.emergency_name, row.emergency_phone].filter(Boolean).join(', ')], ['Date of birth', row.birth_date && formatDate(row.birth_date)], ['Tax or insurance number', row.national_id], ['Bank account', row.bank_account],
  ].filter((pair) => pair[1])), ![row.work_email, row.phone, row.personal_email, row.address].some(Boolean) && empty('No contact details have been entered.')),
  jobCard(row, refresh));

// --- Employment -----------------------------------------------------------------------------
async function jobDialog(row, refresh) {
  const { departments, positions, employees } = await lists();
  await formDialog('Employment', [
    { name: 'department_id', label: 'Department', type: 'select', options: departments, value: row.department_id, optional: true, half: true }, { name: 'position_id', label: 'Position', type: 'select', options: positions, value: row.position_id, optional: true, half: true },
    { name: 'manager_id', label: 'Reports to', type: 'select', options: personOptions(employees, row.id), value: row.manager_id, optional: true, help: 'This person and everybody above decide on leave, times and expenses.' },
    { name: 'employment_type', label: 'Employment', type: 'select', options: EMPLOYMENT, value: row.employment_type, half: true }, { name: 'weekly_minutes', label: 'Hours a week', type: 'hours', value: row.weekly_minutes, half: true },
    { name: 'weekly_from', label: 'New hours valid from', type: 'date', value: today(), visible: (values) => values.weekly_minutes !== undefined && values.weekly_minutes !== row.weekly_minutes },
    { name: 'hire_date', label: 'First day', type: 'date', value: row.hire_date, half: true }, { name: 'probation_until', label: 'Probation until', type: 'date', value: row.probation_until, optional: true, half: true },
    { name: 'last_day', label: 'Last working day', type: 'date', value: row.last_day, optional: true, help: 'After this day the person can no longer sign in. The data stay.' },
  ], { wide: true, success: 'Saved.', after: refresh, onSubmit: (values) => patch(`/api/employees/${row.id}`, values) });
}
const jobCard = (row, refresh) => card('Employment', { actions: isStaff() && button('Change', () => jobDialog(row, refresh), { small: true }) }, facts([
  ['Number', row.number], ['Position', row.position], ['Department', row.department], ['Reports to', row.manager], ['Employment', EMPLOYMENT.find(([key]) => key === row.employment_type)?.[1]], ['Hours a week', formatMinutes(row.weekly_minutes)],
  ['First day', formatDate(row.hire_date)], ['Probation until', row.probation_until && formatDate(row.probation_until)], ['Last working day', row.last_day && formatDate(row.last_day)],
]));

// --- Pay ------------------------------------------------------------------------------------
const CALC = { fixed: 'fixed amount', percent_base: 'of the base salary', percent_gross: 'of the gross pay', overtime_hour: 'per overtime hour' };
export const isPercent = (calc) => calc.startsWith('percent');
export const componentValue = (row, value = row.value) => (isPercent(row.calc) ? `${showValue({ type: 'percent' }, value)} % ${CALC[row.calc]}` : `${money(value)}${row.calc === 'overtime_hour' ? ` ${CALC[row.calc]}` : ''}`);

async function payPart(row, refresh) {
  const { salaries, components, can_change: change } = await get(`/api/employees/${row.id}/salary`);
  const all = isStaff() ? (await get('/api/components')).components.filter((entry) => entry.active) : [];
  const valid = salaries.filter((entry) => entry.valid_from <= today()).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0];
  const salary = () => formDialog('New salary', [
    { name: 'basis', label: 'Paid', type: 'select', options: [['monthly', 'by the month'], ['hourly', 'by the hour']], value: valid?.basis ?? 'monthly', half: true },
    { name: 'amount', label: 'Amount', type: 'money', half: true }, { name: 'valid_from', label: 'Valid from', type: 'date', value: valid ? `${today().slice(0, 7)}-01` : row.hire_date },
  ], { success: 'The salary is saved.', after: refresh, onSubmit: (values) => post(`/api/employees/${row.id}/salary`, values) });
  const assign = (component, own) => formDialog(component.name, [
    { name: 'value', label: isPercent(component.calc) ? 'Different percentage' : 'Different amount', type: isPercent(component.calc) ? 'percent' : 'money', value: own, optional: true, help: `Empty: ${componentValue(component)}.` },
  ], { success: 'Saved.', after: refresh, onSubmit: ({ value }) => post(`/api/employees/${row.id}/components`, { component_id: component.id, assigned: true, value }) });
  const free = all.filter((entry) => !components.some((own) => own.id === entry.id));
  return h('div', { class: 'grid' },
    card('Salary', { actions: change && button('New salary', salary, { small: true, symbol: 'plus' }) }, salaries.length ? table([
      { label: 'Valid from', head: true, value: (entry) => [formatDate(entry.valid_from), entry === valid && [' ', chip('active', 'Valid now')]] },
      { label: 'Amount', num: true, value: (entry) => `${money(entry.amount)} ${entry.basis === 'monthly' ? 'a month' : 'an hour'}` },
      { label: 'Action', action: true, value: (entry) => change && riskyButton('Delete', { title: 'Delete the salary', text: `${money(entry.amount)} from ${formatDate(entry.valid_from)}. The earlier salary is valid again.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/salaries/${entry.id}`), 'aria-label': `Delete the salary from ${formatDate(entry.valid_from)}` }) },
    ], [...salaries].sort((a, b) => b.valid_from.localeCompare(a.valid_from)), { caption: 'Salaries' }) : empty('Without a salary this person is not part of any payroll.')),
    card('Regular additions and deductions', {}, components.length ? h('ul', { class: 'lines' }, components.map((entry) => h('li', null, h('span', null, entry.name, h('small', null, `${entry.kind === 'earning' ? 'Addition' : 'Deduction'}: ${componentValue(entry)}${entry.own_value !== null ? ' (individual)' : ''}`)),
      change && h('span', { class: 'actions' }, button('Change', () => assign(all.find((other) => other.id === entry.id) ?? entry, entry.own_value), { small: true, kind: 'quiet', 'aria-label': `Change ${entry.name}` }),
        riskyButton('Remove', { title: `Remove ${entry.name}`, text: 'It is no longer part of the next payroll.', small: true, success: 'Removed.', after: refresh, work: () => post(`/api/employees/${row.id}/components`, { component_id: entry.id, assigned: false }), 'aria-label': `Remove ${entry.name}` }))))) : empty('None assigned.'),
    change && free.length > 0 && h('div', { class: 'actions' }, free.map((entry) => button(entry.name, () => assign(entry, null), { small: true, symbol: 'plus', 'aria-label': `Assign ${entry.name}` })))),
    !change && isStaff() && note('waiting', h('p', null, 'Only an administrator can change your own pay.')));
}

// --- Leave, time ------------------------------------------------------------------------------
async function leavePart(row, refresh, query) {
  const [{ year, balances, adjustments, can_adjust: canAdjust }, { requests }, { types }] = await Promise.all([get(`/api/leave/balances${search({ employee_id: row.id, year: query.year })}`), get(`/api/leave/requests?employee_id=${row.id}`), get('/api/leave/types')]);
  const tracked = types.filter((type) => type.tracks_balance && type.active);
  const other = row.id !== me();
  return [
    isStaff() && h('div', { class: 'actions page-actions' }, other && button('Enter leave', () => requestDialog(refresh, row.id), { kind: 'primary', symbol: 'plus' }),
      canAdjust && tracked.length > 0 && button('Correct the balance', () => formDialog('Correct the balance', [
        { name: 'type_id', label: 'Kind of leave', type: 'select', options: tracked.map((type) => [type.id, type.name]), value: tracked[0].id, half: true }, { name: 'year', label: 'Leave year', type: 'number', value: year, half: true },
        { name: 'half_days', label: 'Add or take away', type: 'days', help: 'For example 5 for days brought along from last year, -2 to take away.' }, { name: 'reason', label: 'Reason', max: 300 },
      ], { success: 'The balance is corrected.', after: refresh, onSubmit: (values) => post(`/api/employees/${row.id}/leave-adjustments`, values) }))),
    h('div', { class: 'grid' }, balanceCards(balances), adjustmentList(adjustments)), card('Requests', { wide: true }, requestTable(requests, refresh, { own: !other })),
  ];
}
const timePart = async (row, refresh, query) => monthView(await get(`/api/attendance/month${search({ employee_id: row.id, month: query.month })}`), {
  base: `#/people/${row.id}?part=time&`, refresh, employeeId: row.id === me() ? null : row.id, canCorrect: isStaff() || row.id === me(), canDelete: isStaff() && row.id !== me(),
});

// --- Documents --------------------------------------------------------------------------------
async function documentPart(row, refresh) {
  const { documents } = await get(`/api/employees/${row.id}/documents`);
  const add = () => formDialog('Add a document', [
    { name: 'file', label: 'File', type: 'file', help: 'PDF, picture, Word, Excel or text, up to 10 MB.' }, { name: 'visible', label: `${row.first_name} may see it`, type: 'check' },
  ], { submit: 'Save', success: 'The document is saved.', after: refresh, onSubmit: ({ file, visible }) => upload(`/api/employees/${row.id}/documents${search({ name: file.name, visible: visible ? '1' : '0' })}`, file) });
  const change = row.id !== me() || isAdmin(); // colleagues keep the record of people in HR
  return card('Documents', { wide: true, actions: change && button('Add a document', add, { small: true, symbol: 'plus' }) }, documents.length ? h('ul', { class: 'lines' }, documents.map((file) => h('li', null,
    h('span', null, h('a', { href: `/api/documents/${file.id}`, class: 'file' }, icon('file'), file.name), h('small', null, `${fileSize(file.size)}, ${moment(file.created_at)}`)),
    change && h('span', { class: 'actions' }, chip('visibility', file.visible_to_employee ? 'Shared with the person' : 'Only HR', file.visible_to_employee ? 'good' : 'neutral'),
      button(file.visible_to_employee ? 'Stop sharing' : 'Share', async (element) => { if (await attempt(() => patch(`/api/documents/${file.id}`, { visible_to_employee: !file.visible_to_employee }), { button: element, success: 'Saved.' })) await refresh(); }, { small: true, kind: 'quiet', 'aria-label': `${file.visible_to_employee ? 'Stop sharing' : 'Share'} ${file.name}` }),
      riskyButton('Delete', { title: 'Delete the document', text: `${file.name} will be deleted for good.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/documents/${file.id}`), 'aria-label': `Delete ${file.name}` }))))) : empty('No documents yet, for example the employment contract.'));
}

// --- Tasks, goals and reviews -------------------------------------------------------------------
async function taskPart(row, refresh) {
  const [{ tasks }, { goals }, { reviews }] = await Promise.all([get(`/api/employees/${row.id}/tasks`), get(`/api/goals?employee_id=${row.id}`), get(`/api/reviews?employee_id=${row.id}`)]);
  return [
    card('Tasks', { wide: true, actions: button('New task', () => taskDialog(refresh, row.id), { small: true, symbol: 'plus' }) }, taskList(tasks, refresh, { mayTick: (task) => isStaff() || task.assignee_id === me(), text: 'No tasks.', people: false })),
    goalList(goals, row.id, refresh), reviews.length > 0 && h('div', { class: 'grid' }, reviews.map((review) => reviewCard(review, refresh))),
  ];
}

// --- Account ------------------------------------------------------------------------------------
export const showLink = (reply, name) => dialog(reply.purpose === 'reset' ? 'Link for a new password' : 'Invitation', () => {
  const address = `${reply.public_url ?? location.origin}/#/invitation/${reply.token}`;
  return [h('p', null, `Send this link to ${name}. It works once, until ${moment(reply.expires_at)}. The sign-in name is "${reply.login}".`), h('p', { class: 'code small' }, address),
    h('div', { class: 'actions' }, button('Copy the link', async () => {
      try {
        await navigator.clipboard.writeText(address);
        toast('Copied.');
      } catch {
        toast('Copying is not possible here. Please select the text.', 'bad');
      }
    }, { kind: 'primary' })), !reply.public_url && /^(localhost|127\.)/.test(location.hostname) && note('waiting', h('p', null, 'This address works only on this PC. For other devices an administrator has to enter the public address under Company.')),
    h('p', { class: 'hint' }, 'The link is shown only now. Whoever has it can use the account, so send it only to the person.')];
});
async function accountPart(row, refresh) {
  const { account } = row;
  const suggestion = (row.work_email?.split('@')[0] ?? `${row.first_name}.${row.last_name}`).normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9._-]/g, '');
  const create = () => (account ? attempt(() => post(`/api/employees/${row.id}/account`, {})).then(async (reply) => {
    if (reply) await showLink(reply, row.first_name);
  }) : formDialog('Invite', [{ name: 'login', label: 'Sign-in name', value: suggestion, max: 80 }], {
    submit: 'Create the invitation', onSubmit: (values) => post(`/api/employees/${row.id}/account`, values), after: async (reply) => {
      await showLink(reply, row.first_name);
      await refresh();
    },
  }));
  return h('div', { class: 'grid' }, card('Access', { actions: account && chip(account.active ? 'active' : 'blocked', account.active ? (account.has_password ? 'Active' : 'Invited') : 'Blocked', account.active ? (account.has_password ? 'good' : 'waiting') : 'bad') },
    account ? facts([['Sign-in name', account.login], ['Role', ROLES[account.role]]]) : empty(`${row.first_name} cannot sign in yet. Create an invitation and send the link.`),
    h('div', { class: 'actions' }, (!account || account.active) && button(account ? (account.has_password ? 'Link for a new password' : 'New invitation link') : 'Create an invitation', create, { kind: account ? 'normal' : 'primary' }), isAdmin() && account && h('a', { class: 'button quiet', href: '#/users' }, 'Roles and blocking'))),
  card('WhatsApp', {}, h('p', null, 'People link their phone themselves in their profile. If a phone is lost, end the link here.'),
    riskyButton('End the link', { title: 'End the WhatsApp link', text: `The phone of ${row.first_name} can no longer be used until it is linked again.`, confirm: 'End the link', success: 'The link is ended.', after: refresh, work: () => del(`/api/employees/${row.id}/whatsapp`) })));
}

const PARTS = {
  overview: ['Overview', () => true, overview], pay: ['Pay', isStaff, payPart], leave: ['Leave', () => true, leavePart], time: ['Time', () => true, timePart],
  documents: ['Documents', isStaff, documentPart], tasks: ['Tasks and goals', () => true, taskPart], account: ['Account', isStaff, accountPart],
};

export async function personPage({ params, query, refresh }) {
  const row = await get(`/api/employees/${encodeURIComponent(params.id)}`);
  const key = PARTS[query.part]?.[1]() ? query.part : 'overview';
  const name = fullName(row);
  return {
    title: name, back: '/people',
    body: [
      h('div', { class: 'head' }, tile(name, row.department, { large: true }), h('div', null, h('p', null, [row.position, row.department].filter(Boolean).join(', ') || 'No position entered'), row.last_day && row.state !== 'left' ? chip('leaving', `Until ${formatDate(row.last_day)}`, 'waiting') : chip(row.state, row.state === 'upcoming' ? `Starts ${formatDate(row.hire_date)}` : undefined))),
      tabs(Object.entries(PARTS).filter(([, [, allowed]]) => allowed()).map(([part, [label]]) => [part, label, `#/people/${row.id}?part=${part}`]), key, `Parts of the record of ${name}`),
      await PARTS[key][2](row, refresh, query),
    ],
  };
}
