import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileSize, greeting, initials, plural, readValue, showValue, toneOf } from '../../public/js/lib/values.js';

const read = (type, text, currency) => readValue({ type }, text, currency);

test('entries are translated into the units of the server', () => {
  assert.deepEqual(read('money', '1,250.50', 'EUR'), { value: 125050 });
  assert.deepEqual(read('money', '1250', 'JPY'), { value: 1250 });
  assert.deepEqual(read('days', '2,5'), { value: 5 });
  assert.deepEqual(read('days', '-1'), { value: -2 });
  assert.deepEqual(read('hours', '38.5'), { value: 2310 });
  assert.deepEqual(read('hours', '38:30'), { value: 2310 });
  assert.deepEqual(read('percent', '7.35 %'), { value: 735 });
  assert.deepEqual(read('percent', '18.6'), { value: 1860 });
  assert.deepEqual(read('number', '12'), { value: 12 });
  assert.deepEqual(read('text', ' kept as typed '), { value: ' kept as typed ' });
});

test('unclear entries are explained and never guessed', () => {
  for (const [type, text] of [['money', '12.34.5'], ['money', 'about 5'], ['days', '1.3'], ['hours', '7:75'], ['hours', '-1'], ['percent', '1.234'], ['number', '1.5'], ['date', '2026-02-30'], ['month', '2026-13']]) {
    assert.ok(read(type, text, 'EUR').error, `${type} ${text}`);
  }
  assert.match(read('money', 'x', 'EUR').error, /1,250\.00/);
  assert.match(read('money', 'x', 'JPY').error, /1,250\./);
  assert.ok(read('text', '  ').error);
  assert.deepEqual(readValue({ type: 'money', optional: true }, '', 'EUR'), { value: null });
});

test('what is shown can be read again without a change', () => {
  for (const [type, value, currency] of [['money', 123456, 'EUR'], ['money', 5, 'EUR'], ['money', 1234, 'KWD'], ['days', 5], ['days', -3], ['hours', 2310], ['hours', 2309], ['hours', 0], ['percent', 735], ['percent', 1860]]) {
    assert.deepEqual(readValue({ type }, showValue({ type }, value, currency), currency), { value }, `${type} ${value}`);
  }
  assert.equal(showValue({ type: 'text' }, null), '');
});

test('small helpers', () => {
  assert.equal(initials('Mira Novak (demo)'), 'MN');
  assert.equal(initials('Ósk'), 'Ó');
  assert.equal(initials(''), '?');
  assert.equal(toneOf('Office'), toneOf('Office'));
  assert.equal(toneOf(null), 0);
  assert.equal(greeting(8), 'Good morning');
  assert.equal(greeting(19), 'Good evening');
  assert.equal(plural(1, 'person', 'people'), '1 person');
  assert.equal(fileSize(1536), '2 kB');
});

test('holidays are read from pasted lines', async () => {
  globalThis.document ??= { body: { append() {} }, createElement: () => ({ setAttribute() {}, append() {}, dataset: {} }) };
  const { readHolidays } = await import('../../public/js/pages/setup.js');
  assert.deepEqual(readHolidays('2026-12-25 Christmas Day\n\n1.1.2027; New Year\r'), { value: [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2027-01-01', name: 'New Year' }] });
  assert.match(readHolidays('2026-12-25 Christmas\n12/26/2026 Boxing Day').error, /Line 2/);
  assert.match(readHolidays('2026-02-30 Nothing').error, /Line 1/);
  assert.ok(readHolidays(' \n').error);
});
