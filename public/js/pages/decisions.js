// Approving and rejecting, used wherever requests are shown.
import { post } from '../lib/api.js';
import { formDialog } from '../lib/form.js';
import { button, doButton, h } from '../lib/ui.js';

export const decisionButtons = (entry, after) => h('div', { class: 'actions' },
  doButton('Approve', () => post(`/api/approvals/${entry.ref}`, { approve: true }), { kind: 'primary', small: true, success: `Approved: ${entry.person}, ${entry.detail}.`, after, 'aria-label': `Approve ${entry.ref} of ${entry.person}` }),
  button('Reject', () => formDialog(`Reject ${entry.ref}`, [
    { name: 'note', label: 'Reason', type: 'textarea', max: 500, help: `${entry.person} will see it.` },
  ], {
    intro: `${entry.person}: ${entry.title}, ${entry.detail}`, submit: 'Reject', kind: 'danger', success: 'Rejected.', after, onSubmit: ({ note }) => post(`/api/approvals/${entry.ref}`, { approve: false, note }),
  }), { small: true, 'aria-label': `Reject ${entry.ref} of ${entry.person}` }));
