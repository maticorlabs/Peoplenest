// Calendar arithmetic on 'YYYY-MM-DD' text. Shared by server and browser.
const DAY = 86_400_000;
const PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const toNumber = (date) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromNumber = (number) => new Date(number * DAY).toISOString().slice(0, 10);

export function isDate(value) {
  if (typeof value !== 'string' || !PATTERN.test(value)) return false;
  if (value < '1900-01-01' || value > '2199-12-31') return false;
  return fromNumber(toNumber(value)) === value;
}

export function isMonth(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) && isDate(`${value}-01`);
}

export const dayNumber = toNumber;
export const dateFromDayNumber = fromNumber;
export const addDays = (date, days) => fromNumber(toNumber(date) + days);
export const daysBetween = (from, to) => toNumber(to) - toNumber(from);
/** 1 = Monday ... 7 = Sunday */
export const weekday = (date) => ((toNumber(date) + 3) % 7) + 1;
export const monthOf = (date) => date.slice(0, 7);
export const monthStart = (month) => `${month}-01`;

export function addMonths(month, count) {
  const index = +month.slice(0, 4) * 12 + (+month.slice(5, 7) - 1) + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export const monthEnd = (month) => addDays(monthStart(addMonths(month, 1)), -1);

export function eachDay(from, to) {
  const days = [];
  for (let n = toNumber(from), end = toNumber(to); n <= end; n++) days.push(fromNumber(n));
  return days;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const weekdayName = (date) => WEEKDAYS[weekday(date) - 1];
/** 3 Mar 2026 */
export const formatDate = (date) => `${+date.slice(8, 10)} ${MONTHS[+date.slice(5, 7) - 1]} ${date.slice(0, 4)}`;
/** March 2026 */
export const formatMonth = (month) => `${LONG_MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;

/** 3-5 Mar 2026, 30 Dec 2026 - 2 Jan 2027 */
export function formatRange(from, to) {
  if (from === to) return formatDate(from);
  if (monthOf(from) === monthOf(to)) return `${+from.slice(8, 10)}-${formatDate(to)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${formatDate(from).slice(0, -5)} - ${formatDate(to)}`;
  return `${formatDate(from)} - ${formatDate(to)}`;
}

/** Minutes as 7:45 or -0:30 */
export function formatMinutes(minutes) {
  const sign = minutes < 0 ? '-' : '';
  const value = Math.abs(minutes);
  return `${sign}${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/** Half days as 2 or 2.5 */
export const formatHalfDays = (halves) => (halves % 2 === 0 ? String(halves / 2) : (halves / 2).toFixed(1));
export const daysLabel = (halves) => `${formatHalfDays(halves)} ${halves === 2 ? 'day' : 'days'}`;
