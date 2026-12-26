// Pure rules of leave: no database, so every case can be tested directly.
import { addDays, dayNumber, eachDay, weekday } from '../core/dates.js';

/** The leave year is named after the calendar year in which it begins. */
export const leaveYearOf = (date, startMonth) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < startMonth ? 1 : 0);

export function leaveYearRange(year, startMonth) {
  const first = (value) => `${value}-${String(startMonth).padStart(2, '0')}-01`;
  return { from: first(year), to: addDays(first(year + 1), -1) };
}

/** Each day has two slots, so overlaps are simple comparisons of numbers. */
export function slots({ start_date: from, start_part: startPart, end_date: to, end_part: endPart }) {
  return {
    start: dayNumber(from) * 2 + (startPart === 'pm' ? 1 : 0),
    end: dayNumber(to) * 2 + (endPart === 'am' ? 0 : 1),
  };
}

/** Half days that count on one day of a request: 0, 1 or 2. */
export function halvesOn(date, start, end) {
  const morning = dayNumber(date) * 2;
  return Number(start <= morning && morning <= end) + Number(start <= morning + 1 && morning + 1 <= end);
}

/** Half days per leave year, without days off and holidays. */
export function countLeave(period, { workingDays, isHoliday, startMonth }) {
  const { start, end } = slots(period);
  const years = new Map();
  let total = 0;
  for (const date of eachDay(period.start_date, period.end_date)) {
    if (!workingDays.includes(weekday(date)) || isHoliday(date)) continue;
    const halves = halvesOn(date, start, end);
    const year = leaveYearOf(date, startMonth);
    years.set(year, (years.get(year) ?? 0) + halves);
    total += halves;
  }
  return { total, years };
}

/** In the year of joining: proportional to the months left, counting the month of joining, rounded up to half days. */
export function entitlementFor(full, year, startMonth, hireDate) {
  const { from, to } = leaveYearRange(year, startMonth);
  if (hireDate > to) return 0;
  if (hireDate <= from) return full;
  const index = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const months = index(to) - index(hireDate) + 1;
  return Math.ceil((full * months) / 12);
}
