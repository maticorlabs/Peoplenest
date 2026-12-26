import { act, get, patch, post } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formDialog } from '../lib/form.js';
import { hasTeam, isStaff, me, moment, today } from '../lib/state.js';
import { button, card, chip, doButton, empty, h, link, meter, person } from '../lib/ui.js';

const STATES = { self: 'Self-assessment open', assess: 'Assessment by the manager', shared: 'To be read', finished: 'Finished' };
const RATINGS = [[1, '1 - below expectations'], [2, '2 - partly as expected'], [3, '3 - as expected'], [4, '4 - above expectations'], [5, '5 - outstanding']];

export const goalDialog = (goal, employeeId, after) => formDialog(goal ? 'Change the goal' : 'New goal', [
  { name: 'title', label: 'Goal', value: goal?.title, max: 160 },
  { name: 'description', label: 'How do you notice that it is reached?', type: 'textarea', value: goal?.description, max: 2000, rows: 3, optional: true },
  { name: 'due_date', label: 'Until', type: 'date', value: goal?.due_date, optional: true, half: true },
  { name: 'progress', label: 'Progress', type: 'number', unit: '%', value: goal?.progress ?? 0, half: true },
  goal && { name: 'status', label: 'State', type: 'select', options: [['open', 'Open'], ['done', 'Reached'], ['dropped', 'Dropped']], value: goal.status },
], { success: 'The goal is saved.', after, onSubmit: (values) => (goal ? patch(`/api/goals/${goal.id}`, values) : post(`/api/employees/${employeeId}/goals`, values)) });

export const goalList = (goals, employeeId, refresh) => card('Goals', { wide: true, actions: button('New goal', () => goalDialog(null, employeeId, refresh), { small: true, symbol: 'plus' }) },
  goals.length ? h('ul', { class: 'lines goals' }, goals.map((goal) => h('li', null,
    h('div', null, h('strong', null, goal.title), goal.description && h('p', { class: 'text' }, goal.description),
      h('small', null, `${goal.progress} percent${goal.due_date ? `, until ${formatDate(goal.due_date)}` : ''}`), meter(goal.progress, 100, `${goal.progress} percent reached`)),
    h('div', { class: 'actions' }, chip(goal.status === 'open' && goal.due_date && goal.due_date < today() ? 'late' : goal.status, { open: goal.due_date && goal.due_date < today() ? 'Date passed' : 'Open', done: 'Reached', dropped: 'Dropped' }[goal.status], goal.status === 'open' ? (goal.due_date && goal.due_date < today() ? 'bad' : 'waiting') : undefined),
      button('Change', () => goalDialog(goal, employeeId, refresh), { small: true, kind: 'quiet', 'aria-label': `Change the goal ${goal.title}` }))))) : empty('No goals yet. Two or three clear goals are enough.'));

const selfDialog = (review, after) => formDialog('Self-assessment', [
  { name: 'text', label: 'What went well, what was difficult, what do you wish for?', type: 'textarea', rows: 10, max: 5000, value: review.self_text },
], {
  intro: 'As long as you only save it, nobody else can read it. After handing it over it cannot be changed.', wide: true, after,
  submit: 'Hand over', onSubmit: ({ text }) => post(`/api/reviews/${review.id}/self`, { text, done: true }), success: 'Saved.',
  more: [{ label: 'Save as draft', onSubmit: ({ text }) => post(`/api/reviews/${review.id}/self`, { text }) }],
});
const assessDialog = (review, after) => formDialog(`Assessment of ${review.person}`, [
  { name: 'text', label: 'Assessment', type: 'textarea', rows: 10, max: 5000, value: review.manager_text },
  { name: 'rating', label: 'Overall', type: 'select', options: RATINGS, value: review.rating, optional: true, none: 'Not yet chosen' },
], {
  intro: review.self_text ? h('blockquote', { class: 'quote text' }, review.self_text) : h('p', { class: 'hint' }, 'The self-assessment was not handed over yet.'), wide: true, after,
  submit: 'Share with the person', onSubmit: (values) => post(`/api/reviews/${review.id}/assessment`, { ...values, share: true }), success: 'Saved.',
  more: [{ label: 'Save as draft', onSubmit: (values) => post(`/api/reviews/${review.id}/assessment`, values) }],
});

export const reviewCard = (review, refresh) => card(review.cycle, { actions: chip(review.state, STATES[review.state]), hint: `${review.own ? '' : `${review.person}, `}until ${formatDate(review.due_date)}` },
  review.self_text && [h('h3', null, 'Self-assessment'), h('p', { class: 'text' }, review.self_text)],
  review.manager_text && [h('h3', null, review.shared_at ? `Assessment by ${review.reviewer}` : 'Assessment (draft)'), h('p', { class: 'text' }, review.manager_text), review.rating && h('p', null, h('strong', null, RATINGS[review.rating - 1][1]))],
  review.acknowledged_at && h('p', { class: 'hint' }, `Read ${moment(review.acknowledged_at)}`),
  h('div', { class: 'actions' },
    review.own && review.state === 'self' && button(review.self_text ? 'Continue writing' : 'Write the self-assessment', () => selfDialog(review, refresh), { kind: 'primary' }),
    review.own && review.state === 'shared' && doButton('I have read it', () => act(`/api/reviews/${review.id}/acknowledge`), { kind: 'primary', after: refresh, success: 'Thank you.' }),
    review.can_assess && button(review.manager_text ? 'Continue the assessment' : 'Write the assessment', () => assessDialog(review, refresh), { kind: review.state === 'assess' ? 'primary' : 'normal' })));

export async function development({ refresh }) {
  const [{ goals }, { reviews }] = await Promise.all([get('/api/goals'), get('/api/reviews')]);
  return {
    title: 'Goals and reviews',
    actions: (isStaff() || hasTeam()) && link('Reviews of my team', '#/team-reviews', { kind: 'normal' }),
    body: [goalList(goals, me(), refresh), h('h2', { class: 'between' }, 'Reviews'), reviews.length ? h('div', { class: 'grid' }, reviews.map((review) => reviewCard(review, refresh))) : card(null, { wide: true }, empty('No review has been started for you.'))],
  };
}

export async function teamReviews({ query, refresh }) {
  const { reviews } = await get(`/api/reviews?scope=team${query.cycle ? `&cycle_id=${encodeURIComponent(query.cycle)}` : ''}`);
  const order = ['assess', 'self', 'shared', 'finished'];
  return {
    title: 'Reviews of the team', back: '/development',
    body: reviews.length ? order.map((key) => [key, reviews.filter((review) => review.state === key)]).filter(([, rows]) => rows.length).map(([key, rows]) => card(`${{ assess: 'To be assessed', self: 'Self-assessment open', shared: 'Shared, not read yet', finished: 'Finished' }[key]} (${rows.length})`, { wide: true },
      h('ul', { class: 'lines' }, rows.map((review) => h('li', null, person(review.person, `${review.cycle}, until ${formatDate(review.due_date)}`, null),
        h('div', { class: 'actions' }, review.can_assess && button('Assess', () => assessDialog(review, refresh), { small: true, kind: key === 'assess' ? 'primary' : 'normal', 'aria-label': `Assess ${review.person}` }),
          review.shared_at && h('span', { class: 'hint' }, RATINGS[review.rating - 1][1]))))))) : card(null, { wide: true }, empty('No reviews at present. HR starts them for the company or a department.')),
  };
}
