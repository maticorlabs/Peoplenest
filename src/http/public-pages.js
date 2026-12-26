import { formatMonth, formatDate, formatMinutes, localDate } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { Reply } from './router.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const page = (title, body, status = 200) => new Reply(status, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(title)}</title><link rel="icon" href="/icons/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/css/payslip.css"></head><body><main>${body}</main></body></html>`, { 'content-type': 'text/html; charset=utf-8' });

const neutral = () => page('Link not valid', '<h1>This link is not valid</h1><p>It was already used, is older than 10 minutes, or is incomplete. Write "payslip" in WhatsApp to get a new one.</p>', 404);

function payslipPage(slip, zone) {
  const money = (amount) => escape(formatMoney(amount, slip.currency));
  const rows = (kind) => slip.lines.filter((line) => line.kind === kind)
    .map((line) => `<tr><th scope="row">${escape(line.label)}${line.explanation ? `<small>${escape(line.explanation)}</small>` : ''}</th><td>${money(line.amount)}</td></tr>`).join('');
  const facts = [
    ['Name', slip.name], ['Number', slip.number], ['Position', slip.position], ['Department', slip.department], ['Bank account', slip.bank_account],
    ['Working days', `${slip.workdays} of ${slip.month_workdays}`], ['Worked time', formatMinutes(slip.worked_minutes)],
  ].filter(([, value]) => value).map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('');
  return page(`Payslip ${formatMonth(slip.month)}`, `
<header><p>${escape(slip.company)}</p><h1>Payslip ${escape(formatMonth(slip.month))}</h1></header>
<dl>${facts}</dl>
<table><caption>Earnings</caption><tbody>${rows('earning')}</tbody><tfoot><tr><th scope="row">Gross</th><td>${money(slip.gross)}</td></tr></tfoot></table>
<table><caption>Deductions</caption><tbody>${rows('deduction') || '<tr><th scope="row">None</th><td></td></tr>'}</tbody><tfoot><tr><th scope="row">Total</th><td>${money(slip.deductions)}</td></tr></tfoot></table>
<p class="net"><span>Net pay</span><strong>${money(slip.net)}</strong></p>
<p class="note">Approved on ${escape(formatDate(localDate(slip.approved_at, zone)))}. ${escape(slip.notice)} To keep this payslip, print it or save it as PDF now: the link does not work a second time.</p>`);
}

/** The payslip link. The first page only shows a button, because messengers open links for a preview. */
export function publicPages(router, { payslipLinks, settings }) {
  const usable = (token) => /^[\w-]{43}$/.test(token);
  router.get('/p/:token', ({ params }) => (usable(params.token) && payslipLinks.valid(params.token)
    ? page('Your payslip', '<h1>Your payslip</h1><p>The link works once. Open it only if nobody else can see your screen.</p><form method="post"><button>Open payslip</button></form>')
    : neutral()), { open: true });
  // Browsers send "Origin: null" from this page, because it passes no address on. The secret token is the proof.
  router.post('/p/:token', ({ params }) => {
    const slip = usable(params.token) ? payslipLinks.open(params.token) : null;
    return slip ? payslipPage(slip, settings.get('timezone')) : neutral();
  }, { open: true, foreign: true, body: 'none' });
}
