import en from './en.js';

const languages = { en };

/** Fills {placeholders}. A missing key or value is a programming error and is caught by the tests. */
export function text(key, values = {}, language = 'en') {
  const template = languages[language]?.[key] ?? en[key];
  if (template === undefined) throw new Error(`text ${key} is missing`);
  return template.replace(/\{(\w+)\}/g, (_, name) => {
    if (values[name] === undefined || values[name] === null) throw new Error(`text ${key} needs ${name}`);
    return String(values[name]);
  });
}
