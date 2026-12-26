// Understands what people type. Pure functions without any knowledge of the company.
import { addDays, dayNumber, isDate, weekday } from '../core/dates.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const two = (value) => String(value).padStart(2, '0');

/** Without a year the date nearest to today is meant, up to two months back. */
function complete(day, month, year, today) {
  const make = (value) => {
    const date = `${value}-${two(month)}-${two(day)}`;
    return isDate(date) ? date : null;
  };
  if (year) return make(String(year).length === 2 ? `20${year}` : year);
  const current = Number(today.slice(0, 4));
  return [current - 1, current, current + 1].map(make).find((date) => date && dayNumber(date) >= dayNumber(today) - 60) ?? null;
}

/** today, tomorrow, friday, 2026-05-04, 4.5., 4/5/2026 (day first), 4 May, May 4th 2026 */
export function readDate(input, today) {
  const text = String(input).trim().toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ').replace(/^(on|from|the|next|this) /, '');
  if (text === 'today') return today;
  if (text === 'tomorrow') return addDays(today, 1);
  if (text === 'yesterday') return addDays(today, -1);
  const day = DAYS.findIndex((name) => text === name || (text.length >= 3 && name.startsWith(text)));
  if (day >= 0) return addDays(today, ((day + 1 - weekday(today) + 6) % 7) + 1);
  if (isDate(text)) return text;
  let match = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}|\d{2})?)?$/.exec(text);
  if (match) return complete(match[1], match[2], match[3], today);
  match = /^(\d{1,2})(?:st|nd|rd|th|\.)? ?([a-z]{3,9})\.?(?: (\d{4}|\d{2}))?$/.exec(text);
  const named = match ? [match[1], match[2], match[3]] : null;
  match = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(text);
  const [number, name, year] = named ?? (match ? [match[2], match[1], match[3]] : []);
  if (!number) return null;
  const month = MONTHS.indexOf(name.slice(0, 3)) + 1;
  return month ? complete(number, month, year, today) : null;
}

/** "4 May to 6 May", "4.5. - 6.5.", "tomorrow" -> [from, to] or null */
export function readPeriod(input, today) {
  const text = input.trim().replace(/^from /i, '');
  const parts = text.split(/\s+(?:to|until|till|through|-|–)\s+/i);
  if (parts.length > 2) return null;
  const from = readDate(parts[0], today);
  if (!from) return null;
  if (parts.length === 1) return [from, from];
  const to = readDate(parts[1], from);
  return to ? [from, to] : null;
}

export const isYes = (text) => /^(yes|y|yep|yeah|ok|okay|confirm|send)[.!]?$/i.test(text.trim());
export const isNo = (text) => /^(no|n|nope)[.!]?$/i.test(text.trim());
export const isCancel = (text) => /^(cancel|0|stop|exit|quit|end)[.!]?$/i.test(text.trim());
export const readNumber = (text) => (/^\d{1,3}[.)]?$/.test(text.trim()) ? parseInt(text, 10) : null);

const LETTER = '(?:([lea]) ?-?)?(\\d{1,12})';
const RULES = [
  ['help', /^(?:help|menu|hi|hello|hey|start|commands|\?)$/],
  ['balance', /^(?:my )?(?:leave |vacation |holiday )?balance$|^(?:(?:days|leave|vacation) left)$/],
  ['my leave', /^my (?:leave|vacation|leave requests)$|^leave (?:requests|status)$/],
  ['cancel leave', new RegExp(`^(?:cancel|withdraw) (?:my )?(?:leave ?)?l? ?-?(\\d{1,12})$`)],
  ['apply leave', /^(?:(?:apply|request|book|take|new)(?: for)?(?: a| an| some| my)? (?:leave|vacation|time off|day off)|leave|vacation)(?:[ :]+([^]*))?$/],
  ['check in', /^(?:check|clock|punch)[ -]?in$|^start work$/],
  ['check out', /^(?:check|clock|punch)[ -]?out$|^(?:stop|finish|end) work$/],
  ['payslip', /^(?:my )?(?:last |latest )?(?:pay ?slips?|salary slips?)$/],
  ['holidays', /^(?:next |public |bank )?holidays?$/],
  ['done', /^(?:done|finished|complete[d]?)(?: task)? t? ?(\d{1,12})$/],
  ['my tasks', /^(?:my )?tasks?$|^to ?dos?$/],
  ['my expenses', /^my expenses?$|^expenses$/],
  ['expense', /^(?:(?:new|submit|add|claim)(?: an?)? )?expense(?: claim)?(?:[ :]+([^]*))?$/],
  ['ask hr', /^(?:ask|write to|message|contact) hr(?:[ :,]+([^]*))?$/],
  ['question', /^(?:question|answer|reply) (?:no\.? ?)?#?(\d{1,12})(?:[ :,]+([^]*))?$/],
  ['my questions', /^(?:my )?questions?$/],
  ['news', /^(?:news|announcements?)$/],
  ['approvals', /^(?:my )?(?:approvals?|pending|open requests|requests)$/],
  ['approve', new RegExp(`^(?:approve|accept)(?: ${LETTER})?$`)],
  ['reject', new RegExp(`^(?:reject|decline|refuse)(?: ${LETTER}(?:[ :,]+([^]*))?)?$`)],
  ['unlink', /^unlink$/],
];

const ASKS = /^(?:how (?:many|much)|what(?:['’]?s| is| are)?|which|when(?:['’]s| is| are)?|show|tell|send|give|do i|can i|could i|may i|i need|i want|i would like|i['’]d like)\b/;
const REFUSES = /\b(?:not|no|never|cancel|withdraw|wrong|approve|reject|if|why)\b|n['’]t\b/;

/**
 * Whole sentences, only for commands that show something or that ask before they save.
 * Everything that has an effect at once, such as approving or checking in, needs its exact words.
 */
function readSentence(plain) {
  const text = plain.toLowerCase().replace(/\?+$/, '').replace(/^please /, '').replace(/ please$/, '').trim();
  if (text.length > 120 || !ASKS.test(text) || REFUSES.test(text)) return null;
  const has = (words) => new RegExp(`\\b(?:${words})\\b`).test(text);
  if (has('left|remaining|balance|available') && has('leave|vacation|holidays?|days?(?: off)?')) return { name: 'balance', args: [] };
  if (has('pay ?slips?|salary slips?') && !/^(?:how|when)/.test(text)) return { name: 'payslip', args: [] };
  const wish = /^(?:can i|could i|may i|i need|i want|i would like|i['’]d like)(?: to)? (.+)$/.exec(text)?.[1];
  if (wish) {
    const off = /^(?:take |have )?(.{1,60}) off$/.exec(wish)?.[1];
    if (off && !/^(?:a |the |my )?(?:day|time)$/.test(off)) return { name: 'apply leave', args: [off] };
    const leave = /^(?:(?:apply|request|book|take|have|go on)(?: for)? )?(?:a |an |some |my )?(?:leave|vacation|time off|day off)(?: (.{1,100}))?$/.exec(wish);
    return leave ? { name: 'apply leave', args: [leave[1]?.replace(/^on /, '') ?? null] } : null;
  }
  return has('(?:next|public|bank) holidays?|holidays') ? { name: 'holidays', args: [] } : null;
}

/** Finds the command of a message: { name, args } or null. Texts keep their capital letters. */
export function readCommand(input) {
  const text = String(input ?? '').trim().replace(/[ \t]+/g, ' ').replace(/^["']|["']$/g, '');
  const plain = text.replace(/[.!]+$/, '');
  for (const [name, rule] of RULES) {
    const match = new RegExp(rule.source, 'i').exec(plain);
    if (match) return { name, args: match.slice(1).map((value) => value?.trim() || null) };
  }
  return readSentence(plain);
}
