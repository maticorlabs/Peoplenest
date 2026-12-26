// Translation between what people type and what the server stores. No access to the page, so it can be tested alone.
import { isDate, isMonth } from './dates.js';
import { currencyDigits, formatAmount, parseMoney } from './money.js';

const plainNumber = (text) => {
  const value = String(text).trim().replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : null;
};
const trimmed = (number) => String(Math.round(number * 100) / 100);
const good = (value) => ({ value });
const bad = (error) => ({ error });
const EMPTY = 'Please fill in this field.';

const TYPES = {
  number: {
    read: (text) => {
      const value = plainNumber(text);
      return Number.isInteger(value) ? good(value) : bad('Please enter a whole number.');
    },
  },
  /** whole minor units */
  money: {
    read: (text, currency) => {
      const value = parseMoney(text, currency);
      return value === null ? bad(`Please enter an amount such as ${formatAmount(1250 * 10 ** currencyDigits(currency), currency)}.`) : good(value);
    },
    show: (value, currency) => formatAmount(value, currency),
  },
  /** half days, shown as days */
  days: {
    read: (text) => {
      const value = plainNumber(text);
      return value !== null && Number.isInteger(value * 2) ? good(value * 2) : bad('Please enter whole or half days, for example 2.5.');
    },
    show: (value) => trimmed(value / 2),
  },
  /** minutes, shown as hours; 7:30 and 7.5 are the same */
  hours: {
    read: (text) => {
      const clock = /^(\d{1,3}):([0-5]\d)$/.exec(String(text).trim());
      if (clock) return good(Number(clock[1]) * 60 + Number(clock[2]));
      const value = plainNumber(text);
      return value !== null && value >= 0 ? good(Math.round(value * 60)) : bad('Please enter hours, for example 38.5 or 38:30.');
    },
    show: (value) => (Number.isInteger((value / 60) * 100) ? trimmed(value / 60) : `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`),
  },
  /** hundredths of a percent */
  percent: {
    read: (text) => {
      const value = plainNumber(String(text).replace('%', ''));
      const hundredths = value === null ? NaN : Math.round(value * 1e6) / 1e4;
      return value !== null && value >= 0 && Number.isInteger(hundredths) ? good(hundredths) : bad('Please enter a percentage with at most two decimals, for example 7.3.');
    },
    show: (value) => trimmed(value / 100),
  },
  date: { read: (text) => (isDate(text) ? good(text) : bad('Please enter a valid date.')) },
  month: { read: (text) => (isMonth(text) ? good(text) : bad('Please choose a month, for example 2026-03.')) },
};

/** Returns { value } or { error }. An empty optional field becomes null. */
export function readValue(field, text, currency) {
  if (String(text ?? '').trim() === '') return field.optional ? good(null) : bad(EMPTY);
  const type = TYPES[field.type];
  return type ? type.read(text, currency) : good(text);
}

export function showValue(field, value, currency) {
  if (value === null || value === undefined) return '';
  return TYPES[field.type]?.show ? TYPES[field.type].show(value, currency) : String(value);
}

export function initials(name) {
  const words = String(name).replace(/\(.*\)/, '').trim().split(/\s+/).filter(Boolean);
  const first = (word) => [...word][0] ?? '';
  return ((words.length ? first(words[0]) : '?') + (words.length > 1 ? first(words.at(-1)) : '')).toUpperCase();
}

/** The same department always has the same tone. */
export function toneOf(text) {
  let sum = 0;
  for (const letter of String(text ?? '')) sum = (sum * 31 + letter.codePointAt(0)) % 9973;
  return text ? (sum % 6) + 1 : 0;
}

export function greeting(hour) {
  if (hour < 5) return 'Hello';
  if (hour < 12) return 'Good morning';
  return hour < 18 ? 'Good afternoon' : 'Good evening';
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function fileSize(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
