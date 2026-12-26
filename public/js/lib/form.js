// Forms from a list of fields. The server checks everything again; its messages appear at the fields.
import { h } from './dom.js';
import { state } from './state.js';
import { button, dialog, newId, toast } from './ui.js';
import { readValue, showValue } from './values.js';

const INPUTS = {
  text: {}, email: { type: 'email', autocomplete: 'off' }, tel: { type: 'tel', autocomplete: 'off' }, password: { type: 'password' },
  date: { type: 'date' }, time: { type: 'time' }, month: { type: 'month', placeholder: 'YYYY-MM' },
  number: { inputmode: 'numeric' }, money: { inputmode: 'decimal' }, days: { inputmode: 'decimal' }, hours: { inputmode: 'decimal' }, percent: { inputmode: 'decimal' },
};
const UNITS = { days: 'days', hours: 'hours', percent: '%' };

/**
 * field: { name, label, type, value, help, optional, options, half, visible(values), ... }
 * types: text, textarea, email, tel, password, date, time, month, number, money, days, hours, percent,
 *        select, choice (radio buttons), several (check boxes), check (yes or no), file, custom ({ element, read })
 */
function control(field, onchange) {
  const id = newId();
  const help = field.help ? h('small', { id: `${id}-help`, class: 'help' }, field.help) : null;
  const problem = h('small', { id: `${id}-error`, class: 'error', hidden: true });
  const described = [help && `${id}-help`, `${id}-error`].filter(Boolean).join(' ');
  const { currency } = state.session ?? {};
  const label = (...content) => h('label', { for: id }, content, field.optional && !field.quiet ? h('span', { class: 'optional' }, ' (optional)') : null);
  let element;
  let read;
  let body;
  if (field.type === 'custom') {
    ({ element, read } = field);
    body = [h('span', { class: 'label' }, field.label), element];
  } else if (field.type === 'textarea') {
    element = h('textarea', { id, name: field.name, rows: field.rows ?? 4, maxlength: field.max, placeholder: field.placeholder, 'aria-describedby': described });
    element.value = field.value ?? '';
    read = () => readValue(field, element.value);
  } else if (field.type === 'select') {
    const options = [...(field.optional || field.choose ? [[null, field.none ?? (field.optional ? 'None' : 'Please choose')]] : []), ...field.options];
    element = h('select', { id, name: field.name, 'aria-describedby': described }, options.map(([value, text], index) => h('option', { value: String(index), selected: value === (field.value ?? null) }, text)));
    read = () => {
      const value = options[Number(element.value)]?.[0] ?? null;
      return value === null && !field.optional ? { error: 'Please choose an entry.' } : { value };
    };
  } else if (field.type === 'choice' || field.type === 'several') {
    const many = field.type === 'several';
    const boxes = field.options.map(([value, text, detail], index) => {
      const box = h('input', { type: many ? 'checkbox' : 'radio', name: `${id}-${field.name}`, id: `${id}-${index}`, checked: many ? (field.value ?? []).includes(value) : value === field.value });
      return { box, value, row: h('label', { for: `${id}-${index}`, class: 'box' }, box, h('span', null, text, detail && h('small', null, detail))) };
    });
    element = h('fieldset', { class: `boxes${field.inline ? ' inline' : ''}`, 'aria-describedby': described }, h('legend', null, field.label), boxes.map((entry) => entry.row));
    read = () => {
      const chosen = boxes.filter((entry) => entry.box.checked).map((entry) => entry.value);
      if (many) return { value: chosen };
      return chosen.length ? { value: chosen[0] } : { error: 'Please choose an entry.' };
    };
    body = [element];
  } else if (field.type === 'check') {
    element = h('input', { type: 'checkbox', id, name: field.name, checked: Boolean(field.value), 'aria-describedby': described });
    read = () => ({ value: element.checked });
    body = [h('label', { for: id, class: 'box' }, element, h('span', null, field.label))];
  } else if (field.type === 'file') {
    element = h('input', { type: 'file', id, name: field.name, accept: field.accept, 'aria-describedby': described });
    read = () => {
      const [file] = element.files;
      if (!file) return field.optional ? { value: null } : { error: 'Please choose a file.' };
      return file.size > (field.max ?? 10 * 1024 * 1024) ? { error: `The file is larger than ${Math.round((field.max ?? 10 * 1024 * 1024) / 1024 / 1024)} MB.` } : { value: file };
    };
  } else {
    const type = field.type ?? 'text';
    element = h('input', {
      id, name: field.name, ...INPUTS[type], autocomplete: field.autocomplete ?? INPUTS[type].autocomplete, maxlength: field.max, placeholder: field.placeholder ?? INPUTS[type].placeholder,
      min: field.min, 'aria-describedby': described, spellcheck: type === 'password' ? 'false' : null, readOnly: field.fixed,
    });
    element.value = showValue(field, field.value, currency);
    read = () => (type === 'password' ? (element.value ? { value: element.value } : readValue(field, '')) : readValue(field, element.value, currency));
    const unit = type === 'money' ? currency : field.unit ?? UNITS[type];
    body = unit ? [label(field.label), h('div', { class: 'with-unit' }, element, h('span', { 'aria-hidden': 'true' }, unit))] : null;
  }
  body ??= [label(field.label), element];
  const row = h('div', { class: `field${field.half ? ' half' : ''}` }, body, help, problem);
  const target = element.matches?.('input, select, textarea') ? element : element.querySelector?.('input, select, textarea') ?? element;
  row.addEventListener('input', () => onchange?.(field.name));
  return {
    field, row, read, target,
    setError(text) {
      problem.textContent = text ?? '';
      problem.hidden = !text;
      if (text) target.setAttribute?.('aria-invalid', 'true');
      else target.removeAttribute?.('aria-invalid');
      row.classList.toggle('invalid', Boolean(text));
    },
  };
}

/**
 * Returns the form element. onSubmit receives the values and may throw an ApiError with `fields`.
 * `live(values, form)` is called after every change with what can already be read.
 */
export function form(fields, { submit = 'Save', onSubmit, cancel = null, live = null, kind = 'primary', extra = [], more = [] }) {
  const message = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const say = (text) => {
    message.textContent = text ?? '';
    message.hidden = !text;
  };
  const readable = () => Object.fromEntries(controls.map((entry) => [entry.field.name, entry.read().value]));
  const arrange = () => {
    const values = readable();
    for (const entry of controls) if (entry.field.visible) entry.row.hidden = !entry.field.visible(values);
    return values;
  };
  const changed = () => {
    const values = arrange();
    live?.(values);
  };
  const controls = fields.filter(Boolean).filter((field) => field.name).map((field) => control(field, changed));
  const rows = fields.filter(Boolean).map((field) => (field.name ? controls.find((entry) => entry.field === field).row : field.section ? h('h3', { class: 'section' }, field.section) : field.node));
  const send = async (submitter, action) => {
    say(null);
    const values = {};
    let first = null;
    for (const entry of controls) {
      if (entry.row.hidden) {
        entry.setError(null);
        continue;
      }
      const { value, error } = entry.read();
      entry.setError(error);
      if (error) first ??= entry;
      else values[entry.field.name] = value;
    }
    if (first) {
      first.target.focus();
      return;
    }
    if (element.getAttribute('aria-busy') === 'true') return;
    element.setAttribute('aria-busy', 'true');
    submitter?.setAttribute('aria-busy', 'true');
    try {
      await action(values);
    } catch (error) {
      if (error.code === undefined) console.error(error);
      const rest = [];
      for (const [name, text] of Object.entries(error.fields ?? {})) {
        const entry = controls.find((candidate) => candidate.field.name === name && !candidate.row.hidden);
        if (!entry) rest.push(text);
        else {
          entry.setError(text);
          first ??= entry;
        }
      }
      say(first && !rest.length ? null : [error.message, ...rest].join(' '));
      if (first) first.target.focus();
      else message.scrollIntoView({ block: 'nearest' });
    } finally {
      element.removeAttribute('aria-busy');
      submitter?.removeAttribute('aria-busy');
    }
  };
  const main = h('button', { type: 'submit', class: `button ${kind}` }, h('span', null, submit));
  const others = more.map(({ label, onSubmit: action, kind: other = 'normal' }) => button(label, (element2) => send(element2, action), { kind: other }));
  const element = h('form', { novalidate: true, onsubmit: (event) => {
    event.preventDefault();
    send(main, onSubmit);
  } }, h('div', { class: 'fields' }, rows), extra, message, h('div', { class: 'actions end' }, cancel && button('Cancel', cancel), others, main));
  arrange();
  if (live) live(readable());
  return element;
}

/** A form in a dialog. Closes after success and then calls `after`. */
export async function formDialog(title, fields, { intro = null, success = null, after = null, onSubmit, wide = false, more = [], ...options }) {
  const wrap = (action, close) => async (values) => {
    const result = await action(values);
    close({ result });
  };
  const done = await dialog(title, (close) => [
    intro && (intro instanceof Node ? intro : h('p', null, intro)),
    form(fields, { ...options, cancel: () => close(), onSubmit: wrap(onSubmit, close), more: more.map((entry) => ({ ...entry, onSubmit: wrap(entry.onSubmit, close) })) }),
  ], { wide });
  if (!done) return undefined;
  if (success) toast(typeof success === 'function' ? success(done.result) : success);
  await after?.(done.result);
  return done;
}
