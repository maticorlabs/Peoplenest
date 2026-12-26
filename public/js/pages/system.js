// Pages of the administrator: company, users, backups, audit log.
import { act, get, patch, post, query as search, upload } from '../lib/api.js';
import { removeDemo, start } from '../app.js';
import { formatDate } from '../lib/dates.js';
import { form, formDialog } from '../lib/form.js';
import { me, moment, money, today } from '../lib/state.js';
import { attempt, button, card, chip, confirmation, doButton, empty, h, link, note, riskyButton, table, toast } from '../lib/ui.js';
import { fileSize } from '../lib/values.js';
import { WEEKDAYS, currencyOptions, zoneOptions } from './access.js';
import { roleName, showLink } from './person.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((name, index) => [index + 1, name]);

export async function company() {
  const [data, demo] = await Promise.all([get('/api/settings'), get('/api/demo')]);
  return {
    title: 'Company',
    body: h('div', { class: 'grid' }, card('Settings', {}, form([
      { name: 'company_name', label: 'Company name', value: data.company_name, max: 120 }, { name: 'currency', label: 'Currency', type: 'select', options: currencyOptions(data.currency), value: data.currency, half: true, help: 'Fixed as soon as amounts have been saved.' },
      { name: 'timezone', label: 'Time zone', type: 'select', options: zoneOptions(data.timezone), value: data.timezone, half: true }, { name: 'working_days', label: 'Working days', type: 'several', options: WEEKDAYS, value: data.working_days, inline: true, help: 'A change also applies to earlier months, except those with an approved payroll.' },
      { name: 'leave_year_start', label: 'The leave year begins in', type: 'select', options: MONTHS, value: data.leave_year_start, help: 'Fixed as soon as leave has been booked.' },
      { name: 'public_url', label: 'Public address', value: data.public_url || null, optional: true, max: 200, placeholder: 'https://hr.example.com', help: 'The https address under which phones and WhatsApp reach this PC. See the guide "On other devices".' },
    ], { onSubmit: async (values) => {
      await patch('/api/settings', values);
      toast('The settings are saved.');
      await start();
    } })), card('Demo data', {}, demo.loaded ? [h('p', null, 'Fictional people and transactions are loaded.'), button('Remove demo data', removeDemo)] : demo.possible ? [h('p', null, 'Eight fictional people for trying things out. They can be removed completely.'), doButton('Load demo data', () => act('/api/demo'), { success: 'The demo data are loaded.', after: start })] : empty(demo.reason))),
  };
}

export async function users({ refresh }) {
  const { users: rows } = await get('/api/users');
  const edit = (row) => formDialog(`Account of ${row.name}`, [
    { name: 'login', label: 'Sign-in name', value: row.login, max: 80 },
    { name: 'role', label: 'Role', type: 'choice', value: row.role, options: [['employee', 'Employee', 'Own data; as a manager also requests of the own team'], ['hr', 'HR', 'All people, leave, times, pay, recruitment; no change of the own salary'], ['admin', 'Administrator', 'Everything, also users, settings, backups and the audit log']] },
    { name: 'active', label: 'May sign in', type: 'check', value: row.active, help: 'Blocking ends all sessions at once, also WhatsApp.' }, row.locked && { name: 'unlock', label: 'Lift the lock after wrong passwords', type: 'check', value: true },
  ], { after: async (reply) => {
    toast(reply?.link_ended ? 'Saved. The open link for a password does not work any more; please create a new one.' : 'Saved.');
    await (row.employee_id === me() ? start() : refresh());
  }, onSubmit: (values) => patch(`/api/users/${row.id}`, values) });
  const state = (row) => (row.demo ? chip('demo', 'Demo', 'neutral') : !row.active ? chip('blocked', 'Blocked', 'bad') : row.locked ? chip('locked', 'Locked', 'bad') : row.last_day && row.last_day < today() ? chip('left') : row.has_password ? chip('active', 'Active') : chip('invited', 'Invited', 'waiting'));
  return {
    title: 'Users',
    body: [card(null, { wide: true }, table([
      { label: 'Name', head: true, value: (row) => [h('a', { href: `#/people/${row.employee_id}?part=account` }, row.name), h('small', null, row.login)] }, { label: 'Role', value: (row) => roleName(row.role) }, { label: 'State', value: state }, { label: 'Last sign-in', date: true, value: (row) => (row.last_login_at ? moment(row.last_login_at) : 'never') },
      { label: 'Action', action: true, value: (row) => h('span', { class: 'actions' }, button('Change', () => edit(row), { small: true, kind: 'quiet', 'aria-label': `Change the account of ${row.name}` }), row.active && !row.demo && button('Link', async (element) => {
        const reply = await attempt(() => post(`/api/employees/${row.employee_id}/account`, {}), { button: element });
        if (reply) await showLink(reply, row.name);
      }, { small: true, kind: 'quiet', 'aria-label': `Link for a new password for ${row.name}` })) },
    ], rows, { caption: 'Users' })), h('p', { class: 'hint' }, 'New accounts are created on the page of the person under Account.')],
  };
}

const KINDS = { daily: 'Automatic', manual: 'By hand', 'before-restore': 'Before a restore', 'before-update': 'Before an update' };
export async function backups({ refresh }) {
  const { backups: rows, keep, problem } = await get('/api/backups');
  const warning = 'All present data are replaced by those of the backup. The present state is saved as a backup first. Everybody has to sign in again.';
  const restored = async (reply) => {
    if (!reply) return;
    toast('The backup is restored. Please sign in again.');
    location.hash = '/';
    setTimeout(() => location.reload(), 1500);
  };
  const file = h('input', { type: 'file', accept: '.db', onchange: async () => {
    const [chosen] = file.files;
    file.value = '';
    if (chosen && await confirmation('Restore from a file', [`${chosen.name}, ${fileSize(chosen.size)}`, warning], 'Restore')) await restored(await attempt(() => upload('/api/restore', chosen)));
  } });
  return {
    title: 'Backups',
    actions: [doButton('Back up now', () => act('/api/backups'), { kind: 'primary', success: 'The backup is written.', after: refresh }), h('label', { class: 'button normal upload' }, h('span', null, 'Restore from a file'), file)],
    body: [
      problem && note('bad', h('p', null, problem)),
      note('waiting', h('p', null, `A backup is written every day; the newest ${keep} are kept on this PC. Regularly download one and keep it in a safe place on another device. Backups contain salaries and personal data in readable form.`)),
      card(null, { wide: true }, table([
        { label: 'Backup', head: true, date: true, value: (row) => `${formatDate(row.date)}, ${row.time}` }, { label: 'Kind', value: (row) => KINDS[row.kind] }, { label: 'Size', num: true, value: (row) => fileSize(row.size) },
        { label: 'Action', action: true, value: (row) => h('span', { class: 'actions' }, link('Download', `/api/backups/${row.name}`, { kind: 'quiet', small: true, 'aria-label': `Download the backup of ${formatDate(row.date)}, ${row.time}` }), riskyButton('Restore', { title: `Restore the state of ${formatDate(row.date)}, ${row.time}`, text: warning, confirm: 'Restore', small: true, work: () => act(`/api/backups/${row.name}/restore`), after: restored, 'aria-label': `Restore the backup of ${formatDate(row.date)}, ${row.time}` })) },
      ], rows, { caption: 'Backups', empty: 'No backup yet.' })),
    ],
  };
}

const ENTITIES = [['employee', 'Person'], ['account', 'Account'], ['salary', 'Salary'], ['pay_assignment', 'Addition or deduction of a person'], ['payroll', 'Payroll'], ['leave', 'Leave'], ['leave_balance', 'Leave balance'], ['time_correction', 'Time correction'], ['attendance', 'Working time'], ['expense', 'Expense'], ['document', 'Document'], ['settings', 'Settings'], ['whatsapp', 'WhatsApp'], ['claude', 'Claude'], ['secret', 'Stored token'], ['backup', 'Backup']];
const MONEY = { salary: ['amount'], expense: ['amount'] };
const shown = (value, amount) => (amount && Number.isInteger(value) ? money(value) : value === null || value === undefined || value === '' ? 'empty' : typeof value === 'object' ? JSON.stringify(value) : String(value));
export async function audit({ query }) {
  const { entries, more } = await get(`/api/audit${search({ before: query.before, entity: query.entity })}`);
  return {
    title: 'Audit log',
    body: [
      h('form', { class: 'filter' }, h('select', { 'aria-label': 'Area', onchange: (event) => { location.hash = `/audit${search({ entity: event.target.value })}`; } }, [['', 'All areas'], ...ENTITIES].map(([key, text]) => h('option', { value: key, selected: key === (query.entity ?? '') }, text)))),
      card(null, { wide: true }, table([
        { label: 'When', head: true, date: true, value: (row) => moment(row.at) }, { label: 'Who', value: (row) => [row.actor_name ?? 'Nobody signed in', row.channel !== 'web' && h('small', null, row.channel)] }, { label: 'What', value: (row) => [`${row.action.replaceAll('_', ' ')} ${ENTITIES.find(([key]) => key === row.entity)?.[1].toLowerCase() ?? row.entity.replaceAll('_', ' ')}`, row.employee_name && h('small', null, row.employee_name)] },
        { label: 'Changes', value: (row) => row.changes && h('details', null, h('summary', null, Object.keys(row.changes).join(', ').replaceAll('_', ' ')), h('ul', { class: 'text' }, Object.entries(row.changes).map(([key, values]) => h('li', null, `${key.replaceAll('_', ' ')}: ${values.map((value) => shown(value, row.entity === 'payroll_line' || MONEY[row.entity]?.includes(key))).join(' -> ')}`)))) },
      ], entries, { caption: 'Audit log', empty: 'No entries.' }), h('div', { class: 'actions' }, query.before && link('Newest entries', `#/audit${search({ entity: query.entity })}`, { kind: 'normal' }), more && link('Older entries', `#/audit${search({ entity: query.entity, before: entries.at(-1).id })}`, { kind: 'normal' }))),
    ],
  };
}
