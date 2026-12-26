import { del, get, patch, post } from '../lib/api.js';
import { signOut } from '../app.js';
import { formatDate, formatMinutes } from '../lib/dates.js';
import { form, formDialog } from '../lib/form.js';
import { clockTime, me, moment, money, state } from '../lib/state.js';
import { appearance, setAppearance } from '../lib/theme.js';
import { button, card, dialog, empty, facts, h, icon, note, person, riskyButton, toast } from '../lib/ui.js';
import { fileSize } from '../lib/values.js';

const CONTACT = [
  { name: 'phone', label: 'Phone', type: 'tel', half: true }, { name: 'personal_email', label: 'Private e-mail address', type: 'email', half: true },
  { name: 'address', label: 'Address', type: 'textarea', rows: 3, max: 300 },
  { name: 'emergency_name', label: 'Emergency contact', max: 120, half: true }, { name: 'emergency_phone', label: 'Phone of the emergency contact', type: 'tel', half: true },
].map((field) => ({ ...field, optional: true, quiet: true }));

/** Shows the code and waits until the message has arrived. */
async function linkPhone(refresh) {
  const code = await post('/api/profile/whatsapp');
  let timer = null;
  let linked = false;
  const number = code.number?.replace(/\D/g, '');
  await dialog('Link WhatsApp', (close) => {
    const rest = h('p', { class: 'hint', 'aria-live': 'off' });
    const show = () => {
      const seconds = Math.max(0, Math.round((code.expires_at - Date.now()) / 1000));
      rest.textContent = seconds ? `Waiting for your message. The code is valid until ${clockTime(code.expires_at)}.` : 'The code has expired. Please close this window and create a new one.';
      return seconds;
    };
    show();
    timer = setInterval(async () => {
      if (!show()) return;
      const reply = await get('/api/profile/whatsapp').catch(() => null);
      if (reply?.link && !linked) {
        linked = true;
        close();
      }
    }, 3000);
    return [
      h('ol', { class: 'howto' }, h('li', null, 'Open WhatsApp on the phone you want to link.'), h('li', null, 'Send this text to ', h('strong', null, code.number || 'the number of your company'), ':', h('p', { class: 'code' }, code.command))),
      h('div', { class: 'actions' }, number && h('a', { class: 'button primary', href: `https://wa.me/${number}?text=${encodeURIComponent(code.command)}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open WhatsApp with this text'),
        button('Copy the text', async () => {
          try {
            await navigator.clipboard.writeText(code.command);
            toast('Copied.');
          } catch {
            toast('Copying is not possible here. Please select the text.', 'bad');
          }
        })), rest,
      h('p', { class: 'hint' }, 'Send the code only from your own phone. Whoever sends it can use Peoplenest in your name.'),
    ];
  });
  clearInterval(timer);
  if (linked) toast('Your phone is linked. Write "menu" in WhatsApp to begin.');
  await refresh();
}

function whatsappCard(whatsapp, refresh) {
  if (whatsapp.link) {
    return card('WhatsApp', {}, note('good', h('p', null, `Linked${whatsapp.link.phone_end ? ` with the number ending in ${whatsapp.link.phone_end}` : ''} since ${moment(whatsapp.link.linked_at)}.`)),
      riskyButton('Remove the link', { title: 'Remove the link', text: 'This phone can no longer be used with Peoplenest until you link it again.', confirm: 'Remove', success: 'The link is removed.', after: refresh, work: () => del('/api/profile/whatsapp') }));
  }
  return card('WhatsApp', {}, whatsapp.enabled ? [h('p', null, 'Request leave, check in, see your payslip and more by message.'), button('Link my phone', async () => {
    try {
      await linkPhone(refresh);
    } catch (error) {
      toast(error.message, 'bad');
    }
  }, { kind: 'primary' })] : empty('WhatsApp is not switched on in your company yet.'));
}

const passwordDialog = () => formDialog('Change the password', [
  { name: 'current', label: 'Present password', type: 'password', autocomplete: 'current-password' },
  { name: 'password', label: 'New password', type: 'password', autocomplete: 'new-password', help: 'At least 10 characters.' },
], { intro: 'You are signed out on all other devices.', success: 'The password is changed.', onSubmit: (values) => post('/api/password', values) });

export async function profile({ refresh }) {
  const id = me();
  const [own, whatsapp, { documents }, salary] = await Promise.all([get(`/api/employees/${id}`), get('/api/profile/whatsapp'), get(`/api/employees/${id}/documents`), get(`/api/employees/${id}/salary`)]);
  const files = documents.filter((file) => file.visible_to_employee);
  const valid = salary.salaries.filter((row) => row.valid_from <= state.session.today).sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1))[0];
  return {
    title: 'My profile',
    body: h('div', { class: 'grid' },
      card(null, {}, person(`${own.first_name} ${own.last_name}`, [own.position, own.department].filter(Boolean).join(', '), own.department),
        facts([['Number', own.number], ['Manager', own.manager], ['First day', formatDate(own.hire_date)], ['Hours a week', formatMinutes(own.weekly_minutes)], ['Work e-mail', own.work_email], ['Bank account', own.bank_account],
          ['Salary', valid && `${money(valid.amount)} ${valid.basis === 'monthly' ? 'a month' : 'an hour'}`]]), h('p', { class: 'hint' }, 'Something wrong here? Ask HR under Questions.')),
      whatsappCard(whatsapp, refresh),
      card('Contact details', {}, form(CONTACT.map((field) => ({ ...field, value: own[field.name] })), { submit: 'Save', onSubmit: async (values) => {
        await patch('/api/profile', values);
        toast('Your details are saved.');
      } })),
      card('My documents', {}, files.length ? h('ul', { class: 'lines' }, files.map((file) => h('li', null, h('a', { href: `/api/documents/${file.id}`, class: 'file' }, icon('file'), file.name), h('span', { class: 'hint' }, `${fileSize(file.size)}, ${moment(file.created_at)}`)))) : empty('HR has not shared any document with you.')),
      card('Access', {}, facts([['Sign-in name', own.account?.login], ['Role', { employee: 'Employee', hr: 'HR', admin: 'Administrator' }[state.session.user.role]]]),
        h('label', { class: 'field' }, h('span', { class: 'label' }, 'Appearance on this device'), h('select', { onchange: (event) => setAppearance(event.target.value) }, [['auto', 'As the device is set'], ['light', 'Light'], ['dark', 'Dark']].map(([value, text]) => h('option', { value, selected: value === appearance() }, text)))),
        h('div', { class: 'actions' }, button('Change the password', passwordDialog), button('Sign out', signOut, { kind: 'quiet' }))),
    ),
  };
}
