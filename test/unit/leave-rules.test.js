import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countLeave, entitlementFor, halvesOn, leaveYearOf, leaveYearRange, slots } from '../../src/domain/leave-rules.js';

const period = (from, to, startPart = 'full', endPart = 'full') => ({ start_date: from, start_part: startPart, end_date: to, end_part: endPart });
const count = (row, holidays = [], startMonth = 1, workingDays = [1, 2, 3, 4, 5]) => {
  const { total, years } = countLeave(row, { workingDays, isHoliday: (date) => holidays.includes(date), startMonth });
  return { total, years: Object.fromEntries(years) };
};

test('weekends and holidays are not counted', () => {
  // Friday to Monday, Monday is a holiday: one day (the example of US-12)
  assert.equal(count(period('2026-04-03', '2026-04-06'), ['2026-04-06']).total, 2);
  assert.equal(count(period('2026-04-03', '2026-04-06')).total, 4);
  assert.equal(count(period('2026-04-04', '2026-04-05')).total, 0);
  assert.equal(count(period('2026-04-04', '2026-04-05'), [], 1, [6, 7]).total, 4, 'other working days');
});

test('half days at the beginning, at the end and alone', () => {
  assert.equal(count(period('2026-03-02', '2026-03-02', 'am', 'am')).total, 1);
  assert.equal(count(period('2026-03-02', '2026-03-02', 'pm', 'pm')).total, 1);
  assert.equal(count(period('2026-03-02', '2026-03-04', 'pm', 'am')).total, 4);
  assert.equal(count(period('2026-03-06', '2026-03-09', 'pm', 'full')).total, 3);
  assert.equal(count(period('2026-03-07', '2026-03-09', 'pm', 'full')).total, 2, 'a half Saturday costs nothing');
});

test('every leave year is charged with its own days', () => {
  // Thu 31 December 2026 and Mon 4 January 2027; 1 January is a holiday
  assert.deepEqual(count(period('2026-12-31', '2027-01-04'), ['2027-01-01']), { total: 4, years: { 2026: 2, 2027: 2 } });
  assert.deepEqual(count(period('2026-03-31', '2026-04-01'), [], 4), { total: 4, years: { 2025: 2, 2026: 2 } });
});

test('leave years can begin in any month', () => {
  assert.equal(leaveYearOf('2026-03-31', 4), 2025);
  assert.equal(leaveYearOf('2026-04-01', 4), 2026);
  assert.deepEqual(leaveYearRange(2026, 4), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(leaveYearRange(2026, 1), { from: '2026-01-01', to: '2026-12-31' });
});

test('slots make a morning and an afternoon of the same day independent', () => {
  const morning = slots(period('2026-03-02', '2026-03-02', 'am', 'am'));
  const afternoon = slots(period('2026-03-02', '2026-03-02', 'pm', 'pm'));
  assert.ok(morning.end < afternoon.start);
  assert.equal(halvesOn('2026-03-02', morning.start, afternoon.end), 2);
  assert.equal(halvesOn('2026-03-03', morning.start, afternoon.end), 0);
});

test('entitlement in the year of joining is proportional and rounded up to half days', () => {
  assert.equal(entitlementFor(40, 2026, 1, '2020-05-01'), 40);
  assert.equal(entitlementFor(40, 2026, 1, '2026-01-01'), 40);
  assert.equal(entitlementFor(40, 2026, 1, '2026-07-15'), 20);
  assert.equal(entitlementFor(40, 2026, 1, '2026-08-01'), 17, '16.67 half days become 17');
  assert.equal(entitlementFor(40, 2026, 1, '2026-12-31'), 4);
  assert.equal(entitlementFor(40, 2025, 1, '2026-01-01'), 0);
  assert.equal(entitlementFor(24, 2025, 4, '2026-03-10'), 2);
});
