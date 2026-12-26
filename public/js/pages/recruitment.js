import { del, get, patch, post, query as search, upload } from '../lib/api.js';
import { formDialog } from '../lib/form.js';
import { moment, today } from '../lib/state.js';
import { attempt, button, card, chip, empty, facts, h, icon, riskyButton, toast } from '../lib/ui.js';
import { fileSize } from '../lib/values.js';
import { fullName, lists, personOptions } from './people.js';

const STAGES = [['new', 'New'], ['interview', 'Interview'], ['offer', 'Offer'], ['hired', 'Hired'], ['rejected', 'Rejected']];
const stageName = (stage) => STAGES.find(([key]) => key === stage)[1];

async function candidateDialog(row, after) {
  const { departments, positions } = await lists();
  await formDialog(row ? 'Change the candidate' : 'New candidate', [
    { name: 'first_name', label: 'First name', max: 80, half: true }, { name: 'last_name', label: 'Last name', max: 80, half: true },
    { name: 'email', label: 'E-mail', type: 'email', optional: true, half: true }, { name: 'phone', label: 'Phone', type: 'tel', optional: true, half: true },
    { name: 'position_id', label: 'Position', type: 'select', options: positions, optional: true, half: true }, { name: 'department_id', label: 'Department', type: 'select', options: departments, optional: true, half: true },
    { name: 'source', label: 'How did the application reach you?', max: 80, optional: true },
  ].map((field) => ({ ...field, value: row?.[field.name] })), { submit: row ? 'Save' : 'Add', success: 'Saved.', after, onSubmit: (values) => (row ? patch(`/api/candidates/${row.id}`, values) : post('/api/candidates', values)) });
}

export async function recruitment({ query, refresh }) {
  const { candidates } = await get(`/api/candidates${search({ q: query.q })}`);
  return {
    title: 'Recruitment',
    actions: button('New candidate', () => candidateDialog(null, refresh), { kind: 'primary', symbol: 'plus' }),
    body: candidates.length ? h('div', { class: 'stages' }, STAGES.map(([stage, label]) => {
      const rows = candidates.filter((row) => row.stage === stage);
      return h('section', { class: 'stage', 'aria-label': label }, h('h2', null, label, h('span', { class: 'hint' }, ` ${rows.length}`)), rows.map((row) => h('a', { class: 'card', href: `#/recruitment/${row.id}` }, h('strong', null, fullName(row)), h('small', null, [row.position, row.source].filter(Boolean).join(', ') || 'No position'), h('small', null, moment(row.updated_at)))));
    })) : card(null, { wide: true }, empty('No candidates yet. Applications, notes and documents are kept together here until somebody is hired.')),
  };
}

export async function candidate({ params, refresh }) {
  const row = await get(`/api/candidates/${encodeURIComponent(params.id)}`);
  const path = `/api/candidates/${row.id}`;
  const open = row.stage !== 'hired';
  const move = async (stage, element) => {
    if (await attempt(() => patch(path, { stage }), { button: element, success: `Now: ${stageName(stage)}.` })) await refresh();
  };
  const hire = async () => {
    const [{ employees }, { templates }] = await Promise.all([lists(), get('/api/templates')]);
    await formDialog(`Hire ${fullName(row)}`, [
      { name: 'hire_date', label: 'First day', type: 'date', value: today() }, { name: 'manager_id', label: 'Reports to', type: 'select', options: personOptions(employees), optional: true },
      { name: 'template_id', label: 'Start this checklist', type: 'select', options: templates.filter((entry) => entry.kind === 'onboarding').map((entry) => [entry.id, entry.name]), value: templates.find((entry) => entry.kind === 'onboarding')?.id, optional: true },
    ], { submit: 'Hire', onSubmit: (values) => post(`${path}/convert`, values), after: ({ employee_id: id }) => {
      toast('Welcome on board. The record is created.');
      location.hash = `/people/${id}`;
    } });
  };
  return {
    title: fullName(row), back: '/recruitment',
    actions: [chip(row.stage, stageName(row.stage)), row.stage === 'new' && button('Invite to an interview', (element) => move('interview', element), { kind: 'primary' }), row.stage === 'interview' && button('Make an offer', (element) => move('offer', element), { kind: 'primary' }), row.stage === 'offer' && button('Hire', hire, { kind: 'primary' }),
      open && row.stage !== 'rejected' && button('Reject', (element) => move('rejected', element)), row.stage === 'rejected' && button('Consider again', (element) => move('new', element)), row.employee_id && h('a', { class: 'button normal', href: `#/people/${row.employee_id}` }, 'Employee record')],
    body: h('div', { class: 'grid' },
      card('Details', { actions: open && button('Change', () => candidateDialog(row, refresh), { small: true }) }, facts([['E-mail', row.email && h('a', { href: `mailto:${row.email}` }, row.email)], ['Phone', row.phone], ['Position', row.position], ['Department', row.department], ['Source', row.source], ['Entered', moment(row.created_at)]]),
        open && riskyButton('Delete the candidate', { title: 'Delete the candidate', text: 'All details, notes and documents are deleted for good. Do this when you no longer may keep the application.', confirm: 'Delete', success: 'Deleted.', work: () => del(path), after: () => { location.hash = '/recruitment'; } })),
      card('Documents', { actions: button('Add', () => formDialog('Add a document', [{ name: 'file', label: 'File', type: 'file', help: 'PDF, picture, Word, Excel or text, up to 10 MB.' }], { success: 'Saved.', after: refresh, onSubmit: ({ file }) => upload(`${path}/documents${search({ name: file.name })}`, file) }), { small: true, symbol: 'plus' }) },
        row.documents.length ? h('ul', { class: 'lines' }, row.documents.map((file) => h('li', null, h('a', { href: `/api/documents/${file.id}`, class: 'file' }, icon('file'), file.name), h('span', { class: 'actions' }, h('span', { class: 'hint' }, fileSize(file.size)), riskyButton('Delete', { title: 'Delete the document', text: `${file.name} will be deleted for good.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/documents/${file.id}`), 'aria-label': `Delete ${file.name}` }))))) : empty('No documents yet.')),
      card('Notes', { actions: button('Add a note', () => formDialog('Note', [{ name: 'body', label: 'Note', type: 'textarea', rows: 5, max: 4000 }], { success: 'Saved.', after: refresh, onSubmit: (values) => post(`${path}/notes`, values) }), { small: true, symbol: 'plus' }) },
        row.notes.length ? h('ul', { class: 'lines' }, row.notes.map((entry) => h('li', null, h('div', null, h('p', { class: 'text' }, entry.body), h('small', null, `${entry.author ?? 'Former colleague'}, ${moment(entry.created_at)}`))))) : empty('No notes yet.'))),
  };
}
