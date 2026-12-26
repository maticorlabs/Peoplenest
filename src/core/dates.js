export * from '../../public/js/lib/dates.js';
import { isDate, addDays } from '../../public/js/lib/dates.js';

const formats = new Map();

function formatFor(zone) {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formats.get(zone);
}

export function isZone(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 60) return false;
  try {
    formatFor(zone);
    return true;
  } catch {
    return false;
  }
}

function parts(ms, zone) {
  const found = {};
  for (const part of formatFor(zone).formatToParts(ms)) found[part.type] = part.value;
  return found;
}

export function localDate(ms, zone) {
  const p = parts(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localTime(ms, zone, seconds = false) {
  const p = parts(ms, zone);
  return `${p.hour}:${p.minute}${seconds ? `:${p.second}` : ''}`;
}

const isTime = (time) => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
export { isTime };

/** Point in time of a wall clock reading. A reading that a clock change skips moves forward. */
export function zonedToUtc(date, time, zone) {
  if (!isDate(date) || !isTime(time)) throw new RangeError('invalid date or time');
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const offsetAt = (ms) => {
    const p = parts(ms, zone);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
  };
  const before = wanted - offsetAt(wanted - 86_400_000);
  const after = wanted - offsetAt(wanted + 86_400_000);
  if (before === after) return before;
  // Around a clock change: prefer the earlier reading that really shows the wanted time.
  for (const candidate of [Math.min(before, after), Math.max(before, after)]) {
    if (candidate + offsetAt(candidate) === wanted) return candidate;
  }
  return before;
}

/** The end of a stay that may pass midnight. */
export function zonedSpan(date, start, end, zone) {
  const from = zonedToUtc(date, start, zone);
  let to = zonedToUtc(date, end, zone);
  if (to <= from) to = zonedToUtc(addDays(date, 1), end, zone);
  return [from, to];
}
