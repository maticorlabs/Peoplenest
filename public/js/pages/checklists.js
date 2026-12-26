import { del, get, patch, post } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { button, card, chip, empty, h, icon, link, meter, newId, riskyButton, tabs } from '../lib/ui.js';
import { plural } from '../lib/values.js';
import { lists, personOptions } from './people.js';

const KINDS = [['onboarding', 'Joining: counted from the first day'], ['offboarding', 'Leaving: counted from the last day']];
const OWNERS = [['hr', 'HR'], ['manager', 'Manager'], ['employee', 'The person']];
const when = (days) => (days === 0 ? 'on the day' : `${plural(Math.abs(days), 'day')} ${days < 0 ? 'before' : 'after'}`);

/** Any number of tasks with an own line each. */
function itemsField(items) {
  const rows = h('div', { class: 'rows' });
  const add = (item = { title: '', description: null, owner_role: 'hr', offset_days: 0 }) => {
    const id = newId('item');
    const title = h('input', { id, maxlength: 120, 'aria-label': 'Task' });
    title.value = item.title;
    const owner = h('select', { 'aria-label': 'Who' }, OWNERS.map(([key, text]) => h('option', { value: key, selected: key === item.owner_role }, text)));
    const days = h('input', { inputmode: 'numeric', 'aria-label': 'Days before (minus) or after' });
    days.value = String(item.offset_days);
    const row = h('div', { class: 'row' }, title, owner, days, h('button', { type: 'button', class: 'button quiet icon-only', 'aria-label': 'Remove this task', onclick: () => row.remove() }, icon('close')));
    row.read = () => ({ title: title.value, description: item.description, owner_role: owner.value, offset_days: /^[+-]?\d{1,3}$/.test(days.value.trim()) ? Number(days.value) : null });
    rows.append(row);
    return title;
  };
  items.forEach(add);
  return {
    name: 'items', label: 'Tasks', type: 'custom',
    element: h('div', { class: 'stack' }, h('div', { class: 'row head', 'aria-hidden': 'true' }, h('span', null, 'What'), h('span', null, 'Who'), h('span', null, 'Days, minus = before'), h('span')), rows, h('div', null, button('Add a task', () => add().focus(), { small: true, symbol: 'plus' }))),
    read: () => {
      const value = [...rows.children].map((row) => row.read()).filter((row) => row.title.trim());
      if (!value.length) return { error: 'Please add at least one task.' };
      return value.some((row) => row.offset_days === null) ? { error: 'Please enter the days as whole numbers, for example -7 or 14.' } : { value };
    },
  };
}
const templateDialog = (template, after) => formDialog(template ? 'Change the template' : 'New template', [
  { name: 'name', label: 'Name', value: template?.name, max: 80, half: true }, { name: 'kind', label: 'Used for', type: 'select', options: KINDS, value: template?.kind ?? 'onboarding', half: true }, itemsField(template?.items ?? []),
], { wide: true, success: 'Saved.', after, onSubmit: (values) => (template ? patch(`/api/templates/${template.id}`, values) : post('/api/templates', values)) });

async function startDialog(templates, after) {
  const { employees } = await lists();
  await formDialog('Start a checklist', [
    { name: 'employee_id', label: 'For whom?', type: 'select', options: personOptions(employees.filter((row) => row.state !== 'left')), choose: true }, { name: 'template_id', label: 'Which list?', type: 'select', options: templates.map((row) => [row.id, row.name]), value: templates[0]?.id },
  ], { submit: 'Start', success: 'The checklist is started and the tasks are given out.', after, onSubmit: (values) => post('/api/checklists', values) });
}

export async function checklists({ query, refresh }) {
  const part = query.part === 'templates' ? 'templates' : 'running';
  const [{ templates }, { checklists: running }] = await Promise.all([get('/api/templates'), get('/api/checklists')]);
  return {
    title: 'Checklists',
    actions: part === 'templates' ? button('New template', () => templateDialog(null, refresh), { kind: 'primary', symbol: 'plus' }) : templates.length > 0 && button('Start a checklist', () => startDialog(templates, refresh), { kind: 'primary', symbol: 'plus' }),
    body: [tabs([['running', 'Running', '#/checklists'], ['templates', 'Templates', '#/checklists?part=templates']], part, 'Parts of the checklists'),
      part === 'templates' ? h('div', { class: 'grid' }, templates.length ? templates.map((template) => card(template.name, { hint: KINDS.find(([key]) => key === template.kind)[1], actions: [button('Change', () => templateDialog(template, refresh), { small: true, 'aria-label': `Change ${template.name}` }),
        riskyButton('Delete', { title: 'Delete the template', text: `"${template.name}" will be deleted. Lists that are already running stay.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/templates/${template.id}`), 'aria-label': `Delete ${template.name}` })] },
      h('ul', { class: 'lines' }, template.items.map((item) => h('li', null, h('span', null, item.title, h('small', null, OWNERS.find(([key]) => key === item.owner_role)[1])), h('span', { class: 'hint' }, when(item.offset_days))))))) : card(null, { wide: true }, empty('No templates yet.')))
        : card(null, { wide: true }, running.length ? h('ul', { class: 'lines goals' }, running.map((row) => h('li', null, h('div', null, link(row.person, `#/people/${row.employee_id}?part=tasks`), h('small', null, `${row.name}, ${row.kind === 'onboarding' ? 'first' : 'last'} day ${formatDate(row.anchor_date)} - ${row.done} of ${row.total} done`), meter(row.done, row.total, `${row.done} of ${row.total} tasks done`)),
          h('span', { class: 'actions' }, row.overdue > 0 ? chip('overdue', `${row.overdue} overdue`, 'bad') : row.done === row.total ? chip('done') : null, riskyButton('Delete', { title: 'Delete the checklist', text: `All tasks of "${row.name}" for ${row.person} are deleted, also those already done.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/checklists/${row.id}`), 'aria-label': `Delete ${row.name} for ${row.person}` })))))
          : empty('No checklist is running. Start one when somebody joins or leaves.'))],
  };
}
