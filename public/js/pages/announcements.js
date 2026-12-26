import { del, get, post } from '../lib/api.js';
import { formDialog } from '../lib/form.js';
import { moment } from '../lib/state.js';
import { button, card, chip, empty, h, link, meter, riskyButton } from '../lib/ui.js';

const newsDialog = (departments, after) => formDialog('New announcement', [
  { name: 'title', label: 'Title', max: 120 }, { name: 'body', label: 'Text', type: 'textarea', rows: 7, max: 3000 },
  { name: 'department_id', label: 'For', type: 'select', options: departments.map((row) => [row.id, row.name]), optional: true, quiet: true, none: 'Everybody' }, { name: 'whatsapp', label: 'Also send it by WhatsApp to everybody who has linked a phone', type: 'check' },
], { submit: 'Publish', success: 'Published.', after, onSubmit: (values) => post('/api/announcements', values) });

const cycleDialog = (departments, after) => formDialog('Start a review round', [
  { name: 'name', label: 'Name', max: 80, placeholder: 'Yearly review' }, { name: 'due_date', label: 'Finished until', type: 'date' }, { name: 'department_id', label: 'For', type: 'select', options: departments.map((row) => [row.id, row.name]), optional: true, quiet: true, none: 'Everybody' },
], { intro: 'Everybody writes a self-assessment, then the manager writes an assessment and shares it.', submit: 'Start', success: 'The round is started and everybody is informed.', after, onSubmit: (values) => post('/api/review-cycles', values) });

export async function announcements({ refresh }) {
  const [{ announcements: rows }, { departments }, { cycles }] = await Promise.all([get('/api/announcements?scope=all'), get('/api/departments'), get('/api/review-cycles')]);
  return {
    title: 'Announcements',
    actions: button('New announcement', () => newsDialog(departments, refresh), { kind: 'primary', symbol: 'plus' }),
    body: [
      rows.length ? h('div', { class: 'column' }, rows.map((row) => card(row.title, { wide: true, hint: `${row.author ?? 'Former colleague'}, ${moment(row.published_at)}, for ${row.department ?? 'everybody'}`, actions: riskyButton('Delete', { title: 'Delete the announcement', text: `"${row.title}" disappears for everybody.`, small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/announcements/${row.id}`), 'aria-label': `Delete ${row.title}` }) },
        h('p', { class: 'text' }, row.body), h('p', { class: 'hint' }, `Read by ${row.readers} of ${row.audience}`), meter(row.readers, row.audience, `${row.readers} of ${row.audience} have read it`)))) : card(null, { wide: true }, empty('Nothing has been announced yet.')),
      card('Review rounds', { wide: true, actions: button('Start a review round', () => cycleDialog(departments, refresh), { small: true, symbol: 'plus' }) }, cycles.length ? h('ul', { class: 'lines' }, cycles.map((cycle) => h('li', null, h('span', null, link(cycle.name, `#/team-reviews?cycle=${cycle.id}`), h('small', null, `${cycle.people} people, ${cycle.self_done} self-assessments, ${cycle.shared} shared, ${cycle.finished} finished`)),
        h('span', { class: 'actions' }, cycle.finished === cycle.people ? chip('finished', 'Finished') : null, !cycle.self_done && !cycle.shared && riskyButton('Delete', { title: 'Delete the round', text: 'This is possible as long as nobody has written anything.', small: true, success: 'Deleted.', after: refresh, work: () => del(`/api/review-cycles/${cycle.id}`), 'aria-label': `Delete ${cycle.name}` }))))) : empty('No review round yet.')),
    ],
  };
}
