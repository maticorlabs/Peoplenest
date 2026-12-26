import { act, get, post, query as search } from '../lib/api.js';
import { form, formDialog } from '../lib/form.js';
import { isStaff, me, moment } from '../lib/state.js';
import { button, card, chip, doButton, h, table, tabs, toast } from '../lib/ui.js';

export async function questions({ query, refresh }) {
  const all = isStaff() && query.scope !== 'mine';
  const { tickets } = await get(`/api/tickets${search({ scope: all ? 'all' : null, status: all ? query.status : null })}`);
  const ask = () => formDialog('Ask HR', [
    { name: 'subject', label: 'Subject', max: 120 }, { name: 'body', label: 'Your question', type: 'textarea', max: 3000, rows: 6 },
  ], { intro: 'Only you and HR can read questions and answers.', submit: 'Send', success: 'Your question was sent.', after: refresh, onSubmit: (values) => post('/api/tickets', values) });
  return {
    title: 'Questions',
    actions: button('Ask HR', ask, { kind: 'primary', symbol: 'plus' }),
    body: [
      isStaff() && tabs([['all', 'All', '#/questions'], ['open', 'Without answer', '#/questions?status=open'], ['mine', 'My own', '#/questions?scope=mine']], all ? query.status ?? 'all' : 'mine', 'Which questions'),
      card(null, { wide: true }, table([
        { label: 'Subject', head: true, value: (row) => [h('a', { href: `#/questions/${row.id}` }, row.subject), all && h('small', null, row.person)] },
        { label: 'State', value: (row) => chip(row.status) },
        { label: 'Last message', value: (row) => moment(row.updated_at) },
      ], tickets, { caption: 'Questions to HR', empty: all ? 'No questions here.' : 'You have not asked anything yet. HR answers here and, if you use it, in WhatsApp.' })),
    ],
  };
}

export async function question({ params, refresh }) {
  const ticket = await get(`/api/tickets/${encodeURIComponent(params.id)}`);
  const own = ticket.employee_id === me();
  const path = `/api/tickets/${ticket.id}`;
  return {
    title: ticket.subject, back: '/questions',
    actions: [chip(ticket.status), ticket.status !== 'closed' && doButton('Close', () => act(`${path}/close`), { small: true, success: 'The question is closed.', after: refresh })],
    body: card(own ? null : `Question of ${ticket.person}`, { wide: true },
      h('ol', { class: 'chat' }, ticket.messages.map((message) => h('li', { class: message.from_hr === !own ? 'mine' : 'theirs' },
        h('p', { class: 'by' }, message.from_hr ? `HR (${message.author ?? 'former colleague'})` : message.author, ' - ', moment(message.created_at)), h('p', { class: 'text' }, message.body)))),
      form([{ name: 'body', label: own ? 'Your message' : 'Answer', type: 'textarea', max: 3000, rows: 4 }], {
        submit: 'Send',
        onSubmit: async (values) => {
          await post(`${path}/messages`, values);
          toast('Sent.');
          await refresh();
        },
        more: own ? [] : [{ label: 'Send and close', onSubmit: async (values) => {
          await post(`${path}/messages`, { ...values, close: true });
          toast('Sent and closed.');
          await refresh();
        } }],
      }), ticket.status === 'closed' && h('p', { class: 'hint' }, 'A new message opens the question again.')),
  };
}
