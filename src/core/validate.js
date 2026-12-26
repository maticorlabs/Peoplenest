// Allow-list validation: a schema names every permitted field, anything else is refused.
import { AppError } from './errors.js';
import { isDate, isMonth, isTime } from './dates.js';

const bad = (message) => ({ message });
const isBad = (result) => result !== null && typeof result === 'object' && Object.keys(result).length === 1 && 'message' in result;

const field = (check, options = {}) => ({ check, ...options });
// Control characters except tab and line breaks, and marks that reverse the text direction.
const UNWANTED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

export const v = {
  text: (max, options = {}) => field((value) => {
    if (typeof value !== 'string') return bad('Please enter text.');
    if (UNWANTED.test(value)) return bad('The text contains characters that are not allowed.');
    const text = options.lines ? value.replace(/\r\n?/g, '\n').trim() : value.replace(/\s+/g, ' ').trim();
    if (text.length > max) return bad(`At most ${max} characters.`);
    if (options.min && text.length < options.min) return bad(`At least ${options.min} characters.`);
    if (options.pattern && !options.pattern.test(text)) return bad(options.hint ?? 'This entry is not valid.');
    return text;
  }, { ...options, emptyIsNull: true }),
  email: (options = {}) => field((value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return text.length <= 200 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(text) ? text : bad('Please enter a valid e-mail address.');
  }, { ...options, emptyIsNull: true }),
  phone: (options = {}) => field((value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return /^\+?[\d ()/-]{5,25}$/.test(text) ? text : bad('Please enter a phone number, for example +49 30 1234567.');
  }, { ...options, emptyIsNull: true }),
  secret: (min, max, options = {}) => field((value) => {
    if (typeof value !== 'string') return bad('Please enter text.');
    if (value.length < min) return bad(`At least ${min} characters.`);
    return value.length > max ? bad(`At most ${max} characters.`) : value;
  }, options),
  int: (min, max, options = {}) => field((value) => {
    if (!Number.isInteger(value)) return bad('Please enter a whole number.');
    return value < min || value > max ? bad(`Please enter a number from ${min} to ${max}.`) : value;
  }, options),
  bool: (options = {}) => field((value) => (typeof value === 'boolean' ? value : bad('Please choose yes or no.')), options),
  date: (options = {}) => field((value) => (isDate(value) ? value : bad('Please enter a valid date.')), { ...options, emptyIsNull: true }),
  month: (options = {}) => field((value) => (isMonth(value) ? value : bad('Please choose a month.')), options),
  time: (options = {}) => field((value) => (isTime(value) ? value : bad('Please enter a time such as 08:30.')), { ...options, emptyIsNull: true }),
  oneOf: (choices, options = {}) => field((value) => (choices.includes(value) ? value : bad('Please choose one of the given values.')), { ...options, emptyIsNull: true }),
  id: (options = {}) => field((value) => (Number.isSafeInteger(value) && value > 0 ? value : bad('Please choose an entry.')), { ...options, emptyIsNull: true }),
  list: (item, max, options = {}) => field((value) => {
    if (!Array.isArray(value)) return bad('A list is expected.');
    if (value.length > max) return bad(`At most ${max} entries.`);
    const result = [];
    for (const [index, entry] of value.entries()) {
      const checked = item.check(entry);
      if (isBad(checked)) return bad(`Entry ${index + 1}: ${checked.message}`);
      result.push(checked);
    }
    return result;
  }, options),
  object: (schema, options = {}) => field((value) => {
    try {
      return parse(schema, value);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const [name, message] = Object.entries(error.fields ?? {})[0] ?? ['', error.message];
      return bad(name ? `${name}: ${message}` : message);
    }
  }, options),
};

/**
 * Fields are required unless `optional` (then null when missing) or `fallback` is given.
 * With `partial` only the fields that were sent are checked and returned.
 */
export function parse(schema, input, { partial = false } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(400, 'invalid', 'The request has no valid content.');
  }
  const fields = Object.create(null); // even "__proto__" is an ordinary name here
  const result = {};
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(schema, name)) fields[name] = 'This field is not known here.';
  }
  for (const [name, rule] of Object.entries(schema)) {
    let value = Object.hasOwn(input, name) ? input[name] : undefined;
    if (value === undefined && partial) continue;
    if (value === null || value === undefined || (rule.emptyIsNull && typeof value === 'string' && value.trim() === '')) {
      if (rule.fallback !== undefined && value === undefined) result[name] = rule.fallback;
      else if (rule.optional) result[name] = null;
      else fields[name] = 'Please fill in this field.';
      continue;
    }
    value = rule.check(value);
    if (isBad(value)) fields[name] = value.message;
    else result[name] = value;
  }
  if (Object.keys(fields).length) {
    throw new AppError(400, 'invalid', 'Please check the marked entries.', fields);
  }
  return result;
}
