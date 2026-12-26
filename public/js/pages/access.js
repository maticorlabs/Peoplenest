// Pages without navigation: sign-in, set-up, invitation, welcome.
import { act, get, post } from '../lib/api.js';
import { go, start } from '../app.js';
import { mark } from '../lib/dom.js';
import { form } from '../lib/form.js';
import { state } from '../lib/state.js';
import { attempt, button, h, note } from '../lib/ui.js';

const screen = (title, intro, ...content) => h('div', { class: 'access' },
  h('div', { class: 'access-brand' }, mark(), h('strong', null, 'Peoplenest'), state.session?.company && h('span', null, state.session.company)),
  h('main', { class: 'access-main' }, h('h1', null, title), intro && h('p', { class: 'intro' }, intro), content));

export const signIn = () => screen('Sign in', null, form([
  { name: 'login', label: 'Sign-in name', autocomplete: 'username', max: 80 },
  { name: 'password', label: 'Password', type: 'password', autocomplete: 'current-password' },
], {
  submit: 'Sign in',
  onSubmit: async (values) => {
    await post('/api/session', values);
    await start();
  },
}), h('p', { class: 'hint' }, 'No account yet or password forgotten? HR sends you a link. You can also use WhatsApp once your phone is linked in your profile.'));

export const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
const zones = () => {
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set([own, 'UTC', ...all])].filter(Boolean);
};
export const zoneOptions = (present) => [...new Set([present, ...zones()])].filter(Boolean).map((zone) => [zone, zone.replaceAll('_', ' ')]);
export const currencyOptions = (present) => {
  const names = new Intl.DisplayNames('en', { type: 'currency' });
  const codes = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : ['EUR', 'USD', 'GBP', 'CHF', 'INR'];
  return [...new Set([present, ...codes])].filter(Boolean).map((code) => [code, `${code} - ${names.of(code)}`]);
};

export function setup() {
  if (!state.session.setup_here) {
    return screen('Not set up yet', 'Peoplenest has no administrator yet. For your protection the first one can only be created on the PC on which Peoplenest runs, at http://localhost.');
  }
  return screen('Welcome', 'Two steps: your company and your own access. You become the first administrator.', form([
    { section: 'Your company' },
    { name: 'company_name', label: 'Company name', max: 120 },
    { name: 'currency', label: 'Currency', type: 'select', options: currencyOptions(), choose: true, half: true, help: 'Cannot be changed after the first amount.' },
    { name: 'timezone', label: 'Time zone', type: 'select', options: zoneOptions(), value: zones()[0], half: true },
    { name: 'working_days', label: 'Working days', type: 'several', options: WEEKDAYS, value: [1, 2, 3, 4, 5], inline: true },
    { section: 'Your access' },
    { name: 'first_name', label: 'First name', max: 80, half: true, autocomplete: 'given-name' },
    { name: 'last_name', label: 'Last name', max: 80, half: true, autocomplete: 'family-name' },
    { name: 'hire_date', label: 'Your first day in the company', type: 'date', optional: true, help: 'Without a date, today counts.' },
    { name: 'login', label: 'Sign-in name', max: 80, autocomplete: 'username' },
    { name: 'password', label: 'Password', type: 'password', autocomplete: 'new-password', help: 'At least 10 characters. Several words are easy to remember.' },
  ], {
    submit: 'Create the company',
    onSubmit: async (values) => {
      if (!values.hire_date) delete values.hire_date;
      await post('/api/setup', values);
      location.hash = '/welcome';
      await start();
    },
  }));
}

/** After the set-up: with or without examples. */
export async function welcome() {
  const demo = await get('/api/demo');
  const choice = (title, text, action) => h('section', { class: 'card' }, h('h2', null, title), h('p', null, text), h('div', { class: 'actions' }, action));
  return {
    title: 'How would you like to begin?',
    body: h('div', { class: 'grid' },
      choice('With your own people', 'Peoplenest starts empty. The page Today shows the next steps: people, holidays, WhatsApp and backup.', button('Start empty', () => go('/'), { kind: 'primary' })),
      choice('Look around with demo data', 'Eight fictional people with leave, working times, expenses and an approved payroll. All are marked with "(demo)" and can be removed completely with one click.',
        demo.possible ? button('Load demo data', async (element) => {
          if (await attempt(() => act('/api/demo'), { button: element, success: 'The demo data are loaded.' })) {
            location.hash = '/';
            await start();
          }
        }) : h('p', { class: 'hint' }, demo.reason, ' ', demo.loaded && h('a', { href: '#/' }, 'Go to Today')))),

  };
}

/** A one-time link with which a person sets the password. The secret stays behind the # and never reaches a log. */
export async function invitation(token) {
  const path = `/api/invitations/${encodeURIComponent(token)}`;
  let details;
  try {
    details = await get(path);
  } catch (error) {
    return screen('This link does not work', null, note('bad', h('p', null, error.message)), h('p', null, h('a', { href: '#/', class: 'button normal' }, 'Go to the sign-in')));
  }
  state.session = { ...state.session, company: details.company };
  return screen(details.purpose === 'reset' ? 'Choose a new password' : `Welcome, ${details.name}`, `Your sign-in name is "${details.login}".`, form([
    { name: 'login', label: 'Sign-in name', value: details.login, autocomplete: 'username', fixed: true },
    { name: 'password', label: 'New password', type: 'password', autocomplete: 'new-password', help: 'At least 10 characters. Several words are easy to remember.' },
    { name: 'again', label: 'Repeat the password', type: 'password', autocomplete: 'new-password' },
    details.purpose === 'reset' && { node: h('p', { class: 'hint' }, 'All other sign-ins end. A phone linked with WhatsApp has to be linked again in your profile.') },
  ], {
    submit: 'Save and sign in',
    onSubmit: async ({ password, again }) => {
      if (password !== again) throw Object.assign(new Error('Please check the marked entries.'), { code: 'invalid', fields: { again: 'The two passwords are different.' } });
      await post(path, { password });
      history.replaceState(null, '', '#/');
      await start();
    },
  }));
}
