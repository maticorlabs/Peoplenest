import { formatMonth, monthOf } from '../core/dates.js';
import { conflict } from '../core/errors.js';

/** An approved payroll month freezes everything it was calculated from. */
export function createLocks({ db }) {
  const lockedMonth = (employeeId, from, to = from) => db.value(
    `SELECT r.month FROM payroll_runs r JOIN payslips p ON p.run_id = r.id
     WHERE r.status = 'approved' AND p.employee_id = ? AND r.month BETWEEN ? AND ? ORDER BY r.month LIMIT 1`,
    employeeId, monthOf(from), monthOf(to),
  );
  return {
    lockedMonth,
    require(employeeId, from, to = from) {
      const month = lockedMonth(employeeId, from, to);
      if (month) {
        throw conflict(`The payroll of ${formatMonth(month)} is approved, so nothing can be changed in this month any more. HR can add a single line to the next payroll instead.`, 'locked');
      }
    },
    /** How the person was paid on a day; leave of people paid by the hour always influences the pay. */
    paidHourly: (employeeId, date) => db.value(
      'SELECT basis FROM salaries WHERE employee_id = ? AND valid_from <= ? ORDER BY valid_from DESC LIMIT 1', employeeId, date,
    ) === 'hourly',
  };
}
