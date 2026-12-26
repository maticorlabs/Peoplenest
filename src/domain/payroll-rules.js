// Pure payroll calculation. Every amount is a whole number of minor units and every line explains itself.
import { eachDay, formatMinutes, monthEnd, monthStart, weekday } from '../core/dates.js';
import { formatMoney, mulDiv, percentOf } from '../core/money.js';
import { halvesOn } from './leave-rules.js';

const percent = (rate) => `${(rate / 100).toFixed(2).replace(/\.?0+$/, '')} %`;

/**
 * person      hire_date, last_day
 * salaries    [{ basis, amount, valid_from }]
 * timesheet   result of attendance.timesheet for the month
 * absences    approved leave [{ start_slot, end_slot, paid }]
 * components  assigned [{ name, kind, calc, value, prorate }]
 * extras      [{ label, kind, amount }]
 */
export function calculatePayslip({ person, month, salaries, timesheet, absences, components, extras, workingDays, currency }) {
  const lines = [];
  const add = (kind, label, amount, explanation = null) => {
    if (amount !== 0) lines.push({ kind, label, amount, explanation });
  };
  const money = (amount) => formatMoney(amount, currency);
  const workdays = eachDay(monthStart(month), monthEnd(month)).filter((date) => workingDays.includes(weekday(date)));
  const total = workdays.length;
  const employed = (date) => date >= person.hire_date && (!person.last_day || date <= person.last_day);
  const history = [...salaries].sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1));
  const salaryOn = (date) => history.find((row) => row.valid_from <= date) ?? null;

  // One part per salary that was valid during the month.
  const parts = new Map();
  let withoutSalary = 0;
  let unpaid = 0;
  const partOf = (date) => {
    const salary = salaryOn(date);
    if (!salary) return null;
    if (!parts.has(salary)) parts.set(salary, { salary, workdays: 0, unpaid: 0, paidLeave: 0, holidays: 0, worked: 0 });
    return parts.get(salary);
  };
  for (const day of timesheet.days) {
    if (!employed(day.date)) continue;
    const absent = day.workday && !day.holiday ? absences.map((row) => ({ paid: row.paid, halves: halvesOn(day.date, row.start_slot, row.end_slot) })) : [];
    unpaid += absent.reduce((sum, row) => sum + (row.paid ? 0 : row.halves), 0);
    const part = partOf(day.date);
    if (!part) {
      if (day.workday) withoutSalary++;
      continue;
    }
    part.worked += day.worked;
    if (!day.workday) continue;
    part.workdays++;
    if (day.holiday) {
      part.holidays += day.daily_minutes;
      continue;
    }
    for (const { paid, halves } of absent) {
      if (paid) part.paidLeave += (halves * day.daily_minutes) / 2;
      else part.unpaid += halves;
    }
  }

  const ordered = [...parts.values()].sort((a, b) => (a.salary.valid_from < b.salary.valid_from ? -1 : 1));
  for (const part of ordered) {
    const { basis, amount } = part.salary;
    if (basis === 'monthly') {
      add('earning', 'Base salary', mulDiv(amount, part.workdays, total),
        part.workdays === total ? null : `${part.workdays} of ${total} working days of ${money(amount)}`);
      add('earning', 'Unpaid leave', -mulDiv(amount, part.unpaid, total * 2), `${part.unpaid / 2} of ${total} working days`);
    } else {
      const hours = (label, minutes) => {
        const whole = Math.round(minutes);
        add('earning', label, mulDiv(amount, whole, 60), `${formatMinutes(whole)} hours at ${money(amount)}`);
      };
      hours('Worked time', part.worked);
      hours('Paid leave', part.paidLeave);
      hours('Public holidays', part.holidays);
    }
  }
  const base = lines.reduce((sum, line) => sum + line.amount, 0);

  const employedDays = workdays.filter(employed).length;
  const paidHalves = employedDays * 2 - unpaid;
  const overtime = Math.max(0, timesheet.totals.worked - timesheet.totals.planned);
  const amountOf = (component, gross) => {
    switch (component.calc) {
      case 'fixed':
        return component.prorate && paidHalves < total * 2
          ? [mulDiv(component.value, paidHalves, total * 2), `${paidHalves / 2} of ${total} working days of ${money(component.value)}`]
          : [component.value, null];
      case 'percent_base': return [percentOf(base, component.value), `${percent(component.value)} of ${money(base)}`];
      case 'percent_gross': return [percentOf(gross, component.value), `${percent(component.value)} of ${money(gross)}`];
      case 'overtime_hour': return [mulDiv(component.value, overtime, 60), `${formatMinutes(overtime)} hours at ${money(component.value)}`];
      default: throw new Error(`unknown calculation ${component.calc}`);
    }
  };
  const apply = (kind, gross) => {
    for (const component of components.filter((row) => row.kind === kind)) {
      const [amount, explanation] = amountOf(component, gross);
      add(kind, component.name, amount, explanation);
    }
    for (const extra of extras.filter((row) => row.kind === kind)) add(kind, extra.label, extra.amount);
  };
  const sum = (kind) => lines.filter((line) => line.kind === kind).reduce((result, line) => result + line.amount, 0);
  apply('earning', 0);
  const gross = sum('earning');
  apply('deduction', gross);
  const deductions = sum('deduction');
  return {
    lines, gross, deductions, net: gross - deductions, without_salary: withoutSalary,
    work: { workdays: employedDays, month_workdays: total, unpaid_half_days: unpaid, worked_minutes: timesheet.totals.worked },
  };
}
