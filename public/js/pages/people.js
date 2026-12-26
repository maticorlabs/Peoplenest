import { get, post, query as search, upload } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { form, formDialog } from '../lib/form.js';
import { isStaff, today } from '../lib/state.js';
import { attempt, button, card, chip, dialog, empty, h, icon, link, note, person, showError, table, toast } from '../lib/ui.js';
import { plural } from '../lib/values.js';

export const EMPLOYMENT = [['full_time', 'Full time'], ['part_time', 'Part time'], ['temporary', 'Temporary'], ['intern', 'Intern or apprentice']];
export const fullName = (row) => `${row.first_name} ${row.last_name}`;
/** Choices for forms; without one person, for example the person itself as superior. */
export const personOptions = (rows, except = null) => rows.filter((row) => row.id !== except).map((row) => [row.id, fullName(row)]);

export async function lists() {
  const [{ departments }, { positions }, { employees }] = await Promise.all([get('/api/departments'), get('/api/positions'), get(`/api/employees${isStaff() ? '?state=all' : ''}`)]);
  return { departments: departments.map((row) => [row.id, row.name]), positions: positions.map((row) => [row.id, row.name]), employees };
}

/** The first entry; everything else follows on the page of the person. */
async function newPerson() {
  const { departments, positions, employees } = await lists();
  await formDialog('New person', [
    { name: 'first_name', label: 'First name', max: 80, half: true }, { name: 'last_name', label: 'Last name', max: 80, half: true },
    { name: 'hire_date', label: 'First day', type: 'date', value: today(), half: true }, { name: 'number', label: 'Number', max: 20, optional: true, half: true, help: 'Empty: the next free number.' },
    { name: 'department_id', label: 'Department', type: 'select', options: departments, optional: true, half: true }, { name: 'position_id', label: 'Position', type: 'select', options: positions, optional: true, half: true },
    { name: 'manager_id', label: 'Reports to', type: 'select', options: personOptions(employees), optional: true },
    { name: 'employment_type', label: 'Employment', type: 'select', options: EMPLOYMENT, value: 'full_time', half: true }, { name: 'weekly_minutes', label: 'Hours a week', type: 'hours', value: 2400, half: true },
    { name: 'work_email', label: 'Work e-mail', type: 'email', optional: true },
  ], { submit: 'Add', success: 'The person is added.', after: ({ id }) => { location.hash = `/people/${id}`; }, onSubmit: (values) => post('/api/employees', values), wide: true });
}

/** First the file is only checked; it is saved after the figures were seen. */
async function importDialog(refresh) {
  let file = null;
  await dialog('Import people from a table', (close) => {
    const result = h('div', { class: 'stack', 'aria-live': 'polite' });
    const check = form([{ name: 'file', label: 'CSV file', type: 'file', accept: '.csv,text/csv', max: 3 * 1024 * 1024 }], { submit: 'Check the file', onSubmit: async (values) => {
      file = values.file;
      const report = await upload('/api/import', file);
      result.replaceChildren(report.errors.length
        ? note('bad', h('p', null, h('strong', null, `Nothing can be saved yet: ${plural(report.errors.length, 'row')} with a problem.`)), h('ul', { class: 'lines' }, report.errors.slice(0, 50).map((entry) => h('li', null, h('span', null, `Line ${entry.line}: ${entry.message}`)))))
        : note('good', h('p', null, `The file is correct: ${plural(report.created, 'new person', 'new people')}, ${plural(report.changed, 'changed person', 'changed people')}.`), button('Save now', async (element) => {
          const saved = await attempt(() => upload('/api/import?commit=1', file), { button: element });
          if (!saved) return;
          if (!saved.saved) {
            showError(new Error('The data have changed meanwhile. Please check the file again.'));
            return;
          }
          toast('The people are imported.');
          close();
          await refresh();
        }, { kind: 'primary' })));
    } });
    return [h('p', null, 'Save your table as CSV. The first row contains the headings; needed are first_name, last_name and hire_date. People with a known number are changed, all others are added.'),
      h('details', null, h('summary', null, 'All possible headings'), h('p', { class: 'text' }, 'number, first_name, last_name, work_email, personal_email, phone, birth_date, address, emergency_name, emergency_phone, national_id, bank_account, department, position, manager_number, employment_type (full_time, part_time, temporary, intern), weekly_hours, hire_date, last_day, probation_until. Dates as 2026-12-31 or 31.12.2026. New departments and positions are created.')),
      h('p', null, link('Export the present people as a pattern', '/api/export/employees')), check, result];
  }, { wide: true });
}

export async function people({ query, refresh }) {
  const staff = isStaff();
  const [{ employees }, { departments }] = await Promise.all([get(`/api/employees${search({ q: query.q, department_id: query.department, state: staff ? query.state : null })}`), get('/api/departments')]);
  const change = (values) => { location.hash = `/people${search({ ...query, ...values })}`; };
  const field = h('input', { type: 'search', 'aria-label': 'Search for name, position or department', placeholder: 'Search', maxlength: 80 });
  field.value = query.q ?? '';
  const select = (label, options, value, name) => h('select', { 'aria-label': label, onchange: (event) => change({ [name]: event.target.value }) }, options.map(([key, text]) => h('option', { value: key, selected: String(key) === String(value ?? '') }, text)));
  const filtered = Boolean(query.q || query.department);
  return {
    title: 'People',
    actions: staff && [button('New person', () => newPerson(), { kind: 'primary', symbol: 'plus' }), button('Import', () => importDialog(refresh)), link('Export', '/api/export/employees', { kind: 'quiet', symbol: 'download' })],
    body: [
      h('form', { class: 'filter', role: 'search', onsubmit: (event) => {
        event.preventDefault();
        change({ q: field.value.trim() });
      } }, field, h('button', { class: 'button normal icon-only', 'aria-label': 'Search' }, icon('search')),
      departments.length > 0 && select('Department', [['', 'All departments'], ...departments.map((row) => [row.id, row.name])], query.department, 'department'),
      staff && select('State', [['active', 'Employed'], ['upcoming', 'Starting later'], ['left', 'Left'], ['all', 'Everybody']], query.state ?? 'active', 'state')),
      card(null, { wide: true }, employees.length ? table([
        { label: 'Name', head: true, value: (row) => person(fullName(row), row.position, row.department, row.open ? `#/people/${row.id}` : null) },
        { label: 'Department', value: (row) => row.department ?? '' },
        ...(staff ? [{ label: 'Reports to', value: (row) => row.manager ?? '' }, { label: 'First day', date: true, value: (row) => formatDate(row.hire_date) }, { label: 'State', value: (row) => (row.state === 'left' ? chip('left', `Left ${formatDate(row.last_day)}`) : row.last_day ? chip('leaving', `Until ${formatDate(row.last_day)}`, 'waiting') : chip(row.state)) }] : []),
      ], employees, { caption: 'People' }) : empty(filtered ? 'Nobody matches this search.' : 'Nobody here.', filtered && button('Show everybody', () => { location.hash = '/people'; }))),
      h('p', { class: 'hint' }, plural(employees.length, 'person', 'people')),
    ],
  };
}
