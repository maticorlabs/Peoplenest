import { get, query as search } from '../lib/api.js';
import { addMonths, formatHalfDays, formatMinutes, formatMonth } from '../lib/dates.js';
import { state } from '../lib/state.js';
import { formatAmount } from '../lib/money.js';
import { card, empty, h, link, stepper, table, tabs } from '../lib/ui.js';

const show = (value, kind) => ({ money: () => formatAmount(value, state.session.currency), days: () => formatHalfDays(value), minutes: () => formatMinutes(value), number: () => String(value), text: () => String(value ?? '') }[kind]());

/**
 * One series over the months: thin columns from a common base line. Only the highest and
 * the last value are written; every column shows its value when pointed at or focused. The table below has all figures.
 */
function chart({ label, kind, points }) {
  const top = Math.max(...points.map((point) => point.value), 0);
  if (points.length < 2 || top <= 0) return null;
  const unit = kind === 'money' ? ` ${state.session.currency}` : '';
  const name = (text) => (/^\d{4}-\d{2}$/.test(text) ? formatMonth(text) : text);
  const highest = points.findIndex((point) => point.value === top);
  const readout = h('p', { class: 'readout', 'aria-live': 'polite' });
  const rest = `${name(points.at(-1).label)}: ${show(points.at(-1).value, kind)}${unit}`;
  readout.textContent = rest;
  const columns = points.map((point, index) => {
    const bar = h('span', { class: 'bar' });
    bar.style.setProperty('block-size', `${(point.value / top) * 100}%`);
    const text = `${name(point.label)}: ${show(point.value, kind)}${unit}`;
    const tell = () => { readout.textContent = text; };
    return h('li', { tabindex: '0', 'aria-label': text, onpointerenter: tell, onfocus: tell },
      h('span', { class: 'plot' }, (index === highest || index === points.length - 1) && h('span', { class: 'value' }, show(point.value, kind)), bar), h('span', { class: 'tick' }, name(point.label).slice(0, 3)));
  });
  return card(label, { wide: true }, readout, h('ul', { class: 'columns', onpointerleave: () => { readout.textContent = rest; } }, columns));
}

export async function reports({ query }) {
  const { reports: all } = await get('/api/reports');
  const name = all.some((entry) => entry.name === query.name) ? query.name : all[0].name;
  const data = await get(`/api/reports/${name}${search({ period: query.period })}`);
  const base = `#/reports?name=${name}&period=`;
  const monthly = data.period_kind === 'month';
  const text = monthly ? formatMonth(data.period) : data.period_kind === 'leave_year' ? `Leave year ${data.period}` : String(data.period);
  return {
    title: 'Reports',
    actions: link('Save as a table', `/api/reports/${name}/csv${search({ period: data.period })}`, { kind: 'normal', symbol: 'download' }),
    body: [
      tabs(all.map((entry) => [entry.name, entry.title, `#/reports?name=${entry.name}`]), name, 'Reports'),
      stepper(text, base + (monthly ? addMonths(data.period, -1) : data.period - 1), base + (monthly ? addMonths(data.period, 1) : data.period + 1)),
      data.series && chart(data.series),
      card(data.title, { wide: true, hint: data.note }, data.rows.length ? table(data.columns.map((column, index) => ({ label: column.label, head: index === 0, num: column.kind !== 'text', value: (row) => show(row[column.key], column.kind) })), data.rows, {
        caption: `${data.title} ${text}`, foot: Object.fromEntries(data.columns.map((column, index) => [column.label, index === 0 ? 'Total' : column.key in data.totals ? show(data.totals[column.key], column.kind) : ''])),
      }) : empty('There are no figures for this period.')),
    ],
  };
}
