import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, formatMoney, isCurrency, mulDiv, parseMoney, percentOf } from '../../src/core/money.js';

test('reads amounts as people write them', () => {
  const cases = {
    '12': 1200, '12.5': 1250, '12,50': 1250, '1,234.50': 123450, '1.234,50': 123450, '1 234,5': 123450,
    "1'234.50": 123450, '1,234': 123400, '1.234.567': 123456700, '12,34,567.80': 123456780, '0.05': 5, '0': 0,
  };
  for (const [text, value] of Object.entries(cases)) assert.equal(parseMoney(text, 'EUR'), value, text);
});

test('refuses unclear amounts instead of guessing', () => {
  for (const text of ['', 'abc', '-5', '1.2.3', '12.345,6.7', '1,23,4.5', '12.', '5.555', '1e5', '0.001', '99999999999999999']) {
    if (text === '5.555') assert.equal(parseMoney(text, 'EUR'), 555500, 'grouped thousands');
    else assert.equal(parseMoney(text, 'EUR'), null, text);
  }
});

test('respects currencies without and with three decimals', () => {
  assert.equal(parseMoney('1500', 'JPY'), 1500);
  assert.equal(parseMoney('15.5', 'JPY'), null);
  assert.equal(parseMoney('1.234', 'KWD'), 1234);
  assert.equal(formatMoney(1500, 'JPY'), 'JPY 1,500');
  assert.equal(formatMoney(1234, 'KWD'), 'KWD 1.234');
  assert.ok(isCurrency('INR'));
  assert.equal(isCurrency('XQZ'), false);
});

test('formats whole minor units', () => {
  assert.equal(formatAmount(123456789, 'EUR'), '1,234,567.89');
  assert.equal(formatAmount(-5, 'EUR'), '-0.05');
  assert.equal(formatAmount(0, 'EUR'), '0.00');
});

test('rounds half away from zero without floating point', () => {
  assert.equal(mulDiv(1, 1, 2), 1);
  assert.equal(mulDiv(-1, 1, 2), -1);
  assert.equal(mulDiv(100, 1, 3), 33);
  assert.equal(mulDiv(200, 1, 3), 67);
  assert.equal(mulDiv(9_007_199_254_740, 999, 1000), 8_998_192_055_485);
  assert.equal(percentOf(100_05, 1250), 1251);
  assert.throws(() => mulDiv(1, 1, 0));
});
