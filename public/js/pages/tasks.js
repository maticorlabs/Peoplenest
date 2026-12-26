import { get, post } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { hasTeam, isStaff, me, moment } from '../lib/state.js';
import { attempt, button, card, chip, empty, h, tabs } from '../lib/ui.js';

/** The list with check boxes; also used on the person page. */
export const taskList = (tasks, refresh, { mayTick = () => true, text = 'Nothing to do.', people = true } = {}) => (tasks.length ? h('ul', { class: 'tasks' }, tasks.map((task) => {
  const box = h('input', { type: 'checkbox', checked: Boolean(task.done_at), disabled: !mayTick(task), onchange: async () => {
    const done = box.checked;
    if (await attempt(() => post(`/api/tasks/${task.id}/done`, { done }), { success: done ? 'Done.' : 'The task is open again.' })) await refresh();
    else box.checked = !done;
  } });
  return h('li', { class: task.done_at ? 'done' : null }, h('label', { class: 'box' }, box, h('span', null, task.title,
    h('small', null, [people && `for ${task.person}`, task.checklist, task.assignee ? `done by ${task.assignee}` : 'done by HR'].filter(Boolean).join(' - ')), task.description && h('small', null, task.description))),
  task.done_at ? h('span', { class: 'hint' }, `Done ${moment(task.done_at)}`) : chip('due', `${task.overdue ? 'Overdue since' : 'Until'} ${formatDate(task.due_date)}`, task.overdue ? 'bad' : 'neutral'));
})) : empty(text));

export async function taskDialog(after, employeeId = null) {
  const people = (isStaff() || hasTeam()) && !employeeId ? (await get('/api/employees')).employees.filter((row) => row.open) : [];
  await formDialog('New task', [
    people.length > 1 && { name: 'employee_id', label: 'Who has to do it?', type: 'select', options: people.map((row) => [row.id, `${row.first_name} ${row.last_name}`]), value: me() },
    { name: 'title', label: 'What is to do?', max: 120 },
    { name: 'description', label: 'Details', type: 'textarea', max: 1000, rows: 3, optional: true },
    { name: 'due_date', label: 'Until', type: 'date' },
  ], { submit: 'Create', success: 'The task is created.', after, onSubmit: (values) => post('/api/tasks', { employee_id: employeeId ?? me(), ...values }) });
}

export async function tasks({ query, refresh }) {
  const done = query.done === '1';
  const { tasks: rows } = await get(`/api/tasks${done ? '?done=1' : ''}`);
  return {
    title: 'Tasks',
    actions: button('New task', () => taskDialog(refresh), { kind: 'primary', symbol: 'plus' }),
    body: [tabs([['open', 'To do', '#/tasks'], ['done', 'Done', '#/tasks?done=1']], done ? 'done' : 'open', 'Which tasks'), card(null, { wide: true }, taskList(rows, refresh, { text: done ? 'Nothing has been done yet.' : 'Nothing to do.' }))],
  };
}
