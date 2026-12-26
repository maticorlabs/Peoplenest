import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayNumber, eachDay, weekday } from '../../src/core/dates.js';
import { calculatePayslip } from '../../src/domain/payroll-rules.js';

const WEEK = [1, 2, 3, 4, 5];
/** February 2026 has exactly 20 working days. */
function slip({ month = '2026-02', hire = '2020-01-01', last = null, salaries, absences = [], components = [], extras = [], worked = {}, holidays = [] }) {
  const days = eachDay(`${month}-01`, `${month}-${month === '2026-02' ? '28' : '31'}`).map((date) => {
    const employed = date >= hire && (!last || date <= last);
    const workday = employed && WEEK.includes(weekday(date));
    return { date, employed, workday, holiday: holidays.includes(date) ? 'Holiday' : null, worked: worked[date] ?? 0, daily_minutes: 480 };
  });
  const total = days.reduce((sum, day) => sum + day.worked, 0);
  const planned = days.filter((day) => day.workday && !day.holiday).length * 480;
  return calculatePayslip({
    person: { hire_date: hire, last_day: last }, month, salaries, absences, components, extras, workingDays: WEEK, currency: 'EUR',
    timesheet: { days, totals: { worked: total, planned } },
  });
}
const monthly = (amount, from = '2020-01-01') => ({ basis: 'monthly', amount, valid_from: from });
const hourly = (amount, from = '2020-01-01') => ({ basis: 'hourly', amount, valid_from: from });
const away = (from, to, paid) => ({ start_slot: dayNumber(from) * 2, end_slot: dayNumber(to) * 2 + 1, paid });
const line = (result, label) => result.lines.find((row) => row.label === label)?.amount;

test('two of twenty days of unpaid leave cost a tenth of the monthly salary', () => {
  const result = slip({ salaries: [monthly(300_000)], absences: [away('2026-02-05', '2026-02-06', false)] });
  assert.equal(line(result, 'Base salary'), 300_000);
  assert.equal(line(result, 'Unpaid leave'), -30_000);
  assert.equal(result.net, 270_000);
  assert.equal(result.work.unpaid_half_days, 4);
});

test('paid leave and weekends inside unpaid leave change nothing', () => {
  assert.equal(slip({ salaries: [monthly(300_000)], absences: [away('2026-02-02', '2026-02-13', true)] }).net, 300_000);
  // Friday to Monday: only two working days
  assert.equal(slip({ salaries: [monthly(300_000)], absences: [away('2026-02-06', '2026-02-09', false)] }).net, 270_000);
});

test('joining, leaving and a new salary during the month are proportional to working days', () => {
  assert.equal(slip({ hire: '2026-02-16', salaries: [monthly(300_000)] }).net, 150_000);
  assert.equal(slip({ last: '2026-02-06', salaries: [monthly(300_000)] }).net, 75_000);
  const raised = slip({ salaries: [monthly(400_000, '2026-02-16'), monthly(300_000)] });
  assert.deepEqual(raised.lines.map((row) => row.amount), [150_000, 200_000]);
  assert.match(raised.lines[0].explanation, /10 of 20 working days of EUR 3,000.00/);
});

test('a whole month of unpaid leave pays nothing and is never negative', () => {
  const result = slip({ salaries: [monthly(300_001)], absences: [away('2026-01-01', '2026-03-31', false)] });
  assert.equal(result.net, 0);
});

test('hourly pay counts minutes, paid leave and holidays, but not unpaid leave', () => {
  const result = slip({
    salaries: [hourly(2_000)], worked: { '2026-02-02': 495, '2026-02-07': 60 }, holidays: ['2026-02-03'],
    absences: [away('2026-02-04', '2026-02-04', true), away('2026-02-05', '2026-02-05', false)],
  });
  assert.equal(line(result, 'Worked time'), 18_500);
  assert.equal(line(result, 'Public holidays'), 16_000);
  assert.equal(line(result, 'Paid leave'), 16_000);
  assert.equal(result.net, 50_500);
});

test('components are applied in a fixed order and rounded once per line', () => {
  const result = slip({
    salaries: [monthly(333_333)],
    components: [
      { name: 'Pension', kind: 'deduction', calc: 'percent_gross', value: 930 },
      { name: 'Bonus', kind: 'earning', calc: 'percent_base', value: 1_000 },
      { name: 'Union', kind: 'deduction', calc: 'fixed', value: 1_050, prorate: false },
      { name: 'Meals', kind: 'earning', calc: 'fixed', value: 5_000, prorate: false },
    ],
    extras: [{ label: 'Refund', kind: 'earning', amount: 1 }, { label: 'Damage', kind: 'deduction', amount: 99 }],
  });
  assert.equal(line(result, 'Bonus'), 33_333);
  assert.equal(result.gross, 333_333 + 33_333 + 5_000 + 1);
  assert.equal(line(result, 'Pension'), 34_565, '9.3 % of 3,716.67 is 345.65');
  assert.equal(result.deductions, 34_565 + 1_050 + 99);
  assert.equal(result.net, result.gross - result.deductions);
  assert.equal(result.lines.filter((row) => row.kind === 'earning').reduce((sum, row) => sum + row.amount, 0), result.gross);
});

test('a prorated component follows the working days of the employment', () => {
  const component = { name: 'Car', kind: 'earning', calc: 'fixed', value: 10_000 };
  assert.equal(line(slip({ hire: '2026-02-16', salaries: [monthly(0)], components: [{ ...component, prorate: true }] }), 'Car'), 5_000);
  assert.equal(line(slip({ hire: '2026-02-16', salaries: [monthly(0)], components: [{ ...component, prorate: false }] }), 'Car'), 10_000);
});

test('overtime is what exceeds the planned time of the month', () => {
  const component = { name: 'Overtime', kind: 'earning', calc: 'overtime_hour', value: 3_000 };
  const worked = Object.fromEntries(eachDay('2026-02-01', '2026-02-28').filter((date) => WEEK.includes(weekday(date))).map((date) => [date, 480]));
  assert.equal(line(slip({ salaries: [monthly(300_000)], components: [component], worked }), 'Overtime'), undefined);
  worked['2026-02-07'] = 90;
  assert.equal(line(slip({ salaries: [monthly(300_000)], components: [component], worked }), 'Overtime'), 4_500);
});

test('days without a salary are reported', () => {
  assert.equal(slip({ salaries: [monthly(300_000, '2026-02-09')] }).without_salary, 5);
});

test('a prorated component is also reduced by unpaid leave', () => {
  const car = (absences, prorate, more = {}) => line(slip({ salaries: [monthly(0)], absences, components: [{ name: 'Car', kind: 'earning', calc: 'fixed', value: 10_000, prorate }], ...more }), 'Car');
  assert.equal(car([away('2026-02-05', '2026-02-06', false)], true), 9_000);
  assert.equal(car([away('2026-02-05', '2026-02-06', false)], false), 10_000);
  assert.equal(car([away('2026-02-05', '2026-02-06', true)], true), 10_000);
  assert.equal(car([away('2026-02-05', '2026-02-06', false)], true, { hire: '2026-02-16' }), 5_000, 'leave before the first day does not count');
  assert.equal(car([away('2026-02-01', '2026-02-28', false)], true), undefined);
});
