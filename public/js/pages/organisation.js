import { del, get, patch, post } from '../lib/api.js';
import { formDialog } from '../lib/form.js';
import { isStaff } from '../lib/state.js';
import { button, card, empty, h, person, riskyButton, tabs } from '../lib/ui.js';
import { plural } from '../lib/values.js';

/** A tree of nested lists; the lines are drawn by the style sheet. */
function tree(people) {
  const below = new Map();
  for (const row of people) below.set(row.manager_id, [...(below.get(row.manager_id) ?? []), row]);
  const count = (id) => (below.get(id) ?? []).reduce((sum, row) => sum + 1 + count(row.id), 0);
  const level = (id, depth) => h('ul', null, below.get(id).map((row) => {
    const own = person(row.name, [row.position, row.department].filter(Boolean).join(', '), row.department);
    return h('li', null, below.has(row.id) ? h('details', { open: depth < 3 }, h('summary', null, own, h('span', { class: 'hint' }, plural(count(row.id), 'person', 'people'))), level(row.id, depth + 1)) : own);
  }));
  return below.has(null) ? h('div', { class: 'tree' }, level(null, 0)) : empty('Nobody here yet.');
}

function named(path, one, many, rows, refresh) {
  const edit = (row) => formDialog(row ? `Change the ${one}` : `New ${one}`, [{ name: 'name', label: 'Name', value: row?.name, max: 80 }], { success: 'Saved.', after: refresh, onSubmit: (values) => (row ? patch(`${path}/${row.id}`, values) : post(path, values)) });
  return card(many, { actions: isStaff() && button(`New ${one}`, () => edit(null), { small: true, symbol: 'plus' }) }, rows.length ? h('ul', { class: 'lines' }, rows.map((row) => h('li', null, h('span', null, row.name, h('small', null, plural(row.people, 'person', 'people'))),
    isStaff() && h('span', { class: 'actions' }, button('Change', () => edit(row), { small: true, kind: 'quiet', 'aria-label': `Change ${row.name}` }), row.people === 0 && riskyButton('Delete', { title: `Delete the ${one}`, text: `"${row.name}" will be deleted.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`${path}/${row.id}`), 'aria-label': `Delete ${row.name}` }))))) : empty(`No ${many.toLowerCase()} yet.`));
}

export async function organisation({ query, refresh }) {
  const lists = query.part === 'lists';
  const [{ people }, { departments }, { positions }] = await Promise.all([get('/api/orgchart'), get('/api/departments'), get('/api/positions')]);
  return {
    title: 'Organisation',
    body: [tabs([['chart', 'Who reports to whom', '#/organisation'], ['lists', 'Departments and positions', '#/organisation?part=lists']], lists ? 'lists' : 'chart', 'Parts of the organisation'),
      lists ? h('div', { class: 'grid' }, named('/api/departments', 'department', 'Departments', departments, refresh), named('/api/positions', 'position', 'Positions', positions, refresh)) : card(null, { wide: true }, tree(people))],
  };
}
