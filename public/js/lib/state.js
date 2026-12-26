// What the whole interface knows about the signed-in person and the company.
import { formatDate } from './dates.js';
import { formatMoney } from './money.js';

export const state = { session: null };

export const isStaff = () => ['hr', 'admin'].includes(state.session?.user?.role);
export const isAdmin = () => state.session?.user?.role === 'admin';
export const hasTeam = () => Boolean(state.session?.user?.has_team);
export const me = () => state.session?.user?.employee_id;
export const today = () => state.session.today;

export const money = (minor) => formatMoney(minor, state.session.currency);

const formats = new Map();
function zoned(at, options) {
  const key = JSON.stringify([state.session.timezone, options]);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat('en-GB', { timeZone: state.session.timezone, hourCycle: 'h23', ...options }));
  return Object.fromEntries(formats.get(key).formatToParts(at).map((part) => [part.type, part.value]));
}
export function dayOf(at) {
  const { year, month, day } = zoned(at, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${year}-${month}-${day}`;
}
export function clockTime(at) {
  const { hour, minute } = zoned(at, { hour: '2-digit', minute: '2-digit' });
  return `${hour}:${minute}`;
}
/** 14:05 today, otherwise 3 Mar 2026, 14:05 */
export const moment = (at) => (dayOf(at) === today() ? `today, ${clockTime(at)}` : `${formatDate(dayOf(at))}, ${clockTime(at)}`);
