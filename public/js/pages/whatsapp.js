import { act, del, get, patch, post, upload } from '../lib/api.js';
import { form } from '../lib/form.js';
import { clockTime, moment } from '../lib/state.js';
import { attempt, button, card, chip, doButton, empty, facts, fill, h, icon, note, riskyButton, toast } from '../lib/ui.js';

const SECRET = { missing: 'Not entered yet.', saved: 'Saved. Leave empty to keep it.', unreadable: 'Cannot be read any more, please enter it again.' };
const without = (values, ...names) => Object.fromEntries(Object.entries(values).filter(([key, value]) => !names.includes(key) || value !== null));

export async function whatsapp({ refresh }) {
  const [data, claude] = await Promise.all([get('/api/whatsapp'), get('/api/claude')]);
  const ready = data.missing.length === 0;
  const save = async (values) => {
    await patch('/api/whatsapp', without(values, 'wa_token', 'wa_app_secret'));
    toast('Saved.');
    await refresh();
  };
  const answer = h('div', { 'aria-live': 'polite' });
  return {
    title: 'WhatsApp',
    actions: [chip(data.wa_enabled ? 'active' : 'off', data.wa_enabled ? 'Switched on' : 'Switched off'), ready && doButton(data.wa_enabled ? 'Switch off' : 'Switch on', () => patch('/api/whatsapp', { wa_enabled: !data.wa_enabled }), { kind: data.wa_enabled ? 'normal' : 'primary', success: 'Saved.', after: refresh })],
    body: [
      !ready && note('waiting', h('div', null, h('p', null, h('strong', null, 'Still missing: '), `${data.missing.join(', ')}.`), h('p', null, 'The ', h('a', { href: '#/guide/whatsapp' }, 'guide'), ' leads you through the pages of Meta. Without a connection you can try everything in the ', h('a', { href: '#/simulator' }, 'simulator'), '.'))),
      h('div', { class: 'grid' },
        card('1. Access from Meta', {}, form([
          { name: 'wa_phone_number_id', label: 'Phone number ID', value: data.wa_phone_number_id || null, optional: true, quiet: true, help: 'From the page "API Setup" of your app. Not the phone number.' }, { name: 'wa_token', label: 'Permanent access token', type: 'password', autocomplete: 'off', optional: true, quiet: true, help: SECRET[data.secrets.wa_token] },
          { name: 'wa_app_secret', label: 'App secret', type: 'password', autocomplete: 'off', optional: true, quiet: true, help: SECRET[data.secrets.wa_app_secret] }, { name: 'wa_number', label: 'Phone number people write to', value: data.wa_number || null, optional: true, quiet: true, help: 'Filled in by the test if empty.' },
        ], { onSubmit: save }), data.wa_phone_number_id && data.secrets.wa_token === 'saved' && doButton('Test the connection', () => act('/api/whatsapp/test'), { success: (reply) => `Meta answers: ${reply.name} ${reply.number}`, after: refresh })),
        card('2. Messages from Meta to Peoplenest', {}, h('p', null, 'Enter these two values in your app under WhatsApp, Configuration, Webhook, and subscribe to the field "messages".'),
          facts([['Callback URL', data.webhook_url ? h('code', null, data.webhook_url) : 'First enter the public address under Company.'], ['Verify token', h('code', null, data.verify_token)], ['Last message from Meta', data.last_webhook_at ? moment(data.last_webhook_at) : 'none yet']])),
        card('3. Register an own number', {}, h('p', null, 'Needed once for the number of your company, not for the test number of Meta. Before that, add and confirm the number at Meta.'), form([
          { name: 'account_id', label: 'WhatsApp Business account ID', max: 40 }, { name: 'pin', label: 'PIN with six digits', max: 6, help: 'Choose one and write it down: it protects the number from now on. If the number already has a PIN, enter that one. Peoplenest does not keep it.' },
        ], { submit: 'Register', kind: 'normal', onSubmit: async (values) => {
          await post('/api/whatsapp/register', values);
          toast('The number is registered.');
          await refresh();
        } })),
        card('4. Notices', {}, form([
          { name: 'wa_notices', label: 'Send requests, decisions and payslip notices by WhatsApp', type: 'check', value: data.wa_notices }, { name: 'wa_template_name', label: 'Name of the approved template', value: data.wa_template_name || null, optional: true, quiet: true, help: 'Only needed for people who have not written for 24 hours. Without it they see notices in the web application only. Text of the template: "News from Peoplenest: {{1}} Please answer here or open the application."' },
          { name: 'wa_template_language', label: 'Language of the template', value: data.wa_template_language, max: 12, half: true }, { name: 'wa_api_version', label: 'API version', value: data.wa_api_version, max: 8, half: true },
        ], { onSubmit: save })),
        card('State', {}, facts([['Linked phones', String(data.linked)], ['Waiting', String(data.outbox.queued ?? 0)], ['Sent', String((data.outbox.sent ?? 0) + (data.outbox.delivered ?? 0) + (data.outbox.read ?? 0))], ['Failed', String(data.outbox.failed ?? 0)], ['Not sent', String(data.outbox.skipped ?? 0)]]),
          data.problems.length > 0 && h('ul', { class: 'lines' }, data.problems.map((row) => h('li', null, h('span', null, row.person, h('small', null, `${moment(row.created_at)}: ${row.error ?? 'no reason given'}`)), row.can_retry > 0 && doButton('Send again', () => act(`/api/whatsapp/messages/${row.id}/retry`), { small: true, success: 'The message is sent again.', after: refresh, 'aria-label': `Send the message to ${row.person} again` }))))),
        card('Understanding free sentences with Claude', { wide: true, hint: 'Optional', actions: chip(claude.claude_enabled ? 'active' : 'off', claude.claude_enabled ? 'Switched on' : 'Switched off') },
          h('p', null, 'All commands work without it. With Claude, people can also write "I need next Friday off". Claude only chooses one of the fixed commands; rights are checked by Peoplenest and every change is confirmed by the person. Only the sentence is sent to Anthropic, no name and no number. Every sentence costs a small amount on your Anthropic account. The model Claude Opus 5.6 requires that Anthropic may store requests for 30 days.'),
          form([
            { name: 'claude_enabled', label: 'Use Claude for sentences that are no command', type: 'check', value: claude.claude_enabled }, { name: 'claude_key', label: 'API key from console.anthropic.com', type: 'password', autocomplete: 'off', optional: true, quiet: true, help: SECRET[claude.key], half: true }, { name: 'claude_model', label: 'Model', value: claude.claude_model, max: 60, half: true },
          ], { onSubmit: async (values) => {
            await patch('/api/claude', without(values, 'claude_key'));
            toast('Saved.');
            await refresh();
          } }),
          claude.key === 'saved' && [h('h3', null, 'Try a sentence'), form([{ name: 'text', label: 'Sentence', max: 500, value: 'I would like to have next Friday off' }], { submit: 'Ask Claude', kind: 'normal', onSubmit: async (values) => {
            fill(answer);
            const { result } = await post('/api/claude/test', values);
            fill(answer, note(result ? 'good' : 'waiting', result ? h('pre', null, JSON.stringify(result, null, 2)) : h('p', null, 'Claude found no fitting command. The person would see the normal help.')));
          } }), answer])),
    ],
  };
}

export const TRIES = ['menu', 'balance', 'apply leave', 'my leave', 'check in', 'check out', 'payslip', 'expense', 'holidays', 'my tasks', 'approvals', 'ask hr', 'cancel'];

/** The same conversation as by phone, without Meta. Nothing leaves this PC. */
export async function simulator({ query }) {
  const { people } = await get('/api/simulator');
  const id = people.some((row) => row.id === Number(query.person)) ? Number(query.person) : (people.find((row) => row.demo && !row.team) ?? people[0])?.id;
  if (!id) return { title: 'Simulator', body: card(null, { wide: true }, empty('Nobody can be used here yet.')) };
  const { messages } = await get(`/api/simulator/${id}`);
  const list = h('ol', { class: 'chat phone', 'aria-live': 'polite', tabindex: '0', 'aria-label': 'Conversation' });
  /** Links to a payslip can be opened; everything else stays plain text. */
  const body = (text) => (text ?? '').split(/(https?:\/\/\S+)/).map((part) => (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(part) || part.startsWith(location.origin) ? h('a', { href: part, target: '_blank', rel: 'noopener' }, part) : part));
  const show = (rows) => {
    fill(list, rows.length ? rows.map((row) => h('li', { class: row.direction === 'in' ? 'mine' : 'theirs' }, h('p', { class: 'text' }, row.type === 'file' ? h('span', { class: 'file' }, icon('file'), 'Picture or file') : body(row.body ?? '(text already removed)')), h('p', { class: 'by' }, clockTime(row.at)))) : h('li', { class: 'theirs' }, h('p', { class: 'text' }, 'Write "menu" to begin.')));
    list.scrollTop = list.scrollHeight;
  };
  const field = h('input', { 'aria-label': 'Message', maxlength: 4000, autocomplete: 'off', placeholder: 'Write a message' });
  const send = async (text, element = null) => {
    if (!text.trim()) return;
    const reply = await attempt(() => post('/api/simulator', { employee_id: id, text }), { button: element });
    if (reply) {
      field.value = '';
      show(reply.messages);
    }
    field.focus();
  };
  const submit = h('button', { class: 'button primary' }, h('span', null, 'Send'));
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,application/pdf', 'aria-label': 'Send a receipt', onchange: async () => {
    const [chosen] = file.files;
    file.value = '';
    const reply = chosen && await attempt(() => upload(`/api/simulator/${id}/file`, chosen));
    if (reply) show(reply.messages);
  } });
  show(messages);
  requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  return {
    title: 'Simulator',
    body: [
      h('p', { class: 'lead' }, 'Try the WhatsApp commands. Requests are really entered, but no message leaves this PC.'),
      h('div', { class: 'simulator' },
        h('div', { class: 'card' }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Writing as'), h('select', { onchange: (event) => { location.hash = `/simulator?person=${event.target.value}`; } }, people.map((row) => h('option', { value: String(row.id), selected: row.id === id }, `${row.name}${row.team ? ', manager' : ''}${row.demo ? '' : ' (you)'}`)))),
          h('div', null, h('p', { class: 'label' }, 'Try'), h('div', { class: 'actions' }, TRIES.map((text) => button(text, (element) => send(text, element), { small: true })))),
          !people.some((row) => row.demo) && h('p', { class: 'hint' }, 'With demo data you can also write as other people.'),
          riskyButton('Clear the conversation', { title: 'Clear the conversation', text: 'Only the messages are deleted. Requests that were made stay.', confirm: 'Clear', small: true, success: 'Cleared.', work: () => del(`/api/simulator/${id}`), after: () => show([]) })),
        h('div', { class: 'card conversation' }, list, h('form', { class: 'composer', onsubmit: (event) => {
          event.preventDefault();
          send(field.value, submit);
        } }, h('label', { class: 'button normal icon-only upload' }, icon('plus'), file), field, submit))),
    ],
  };
}
