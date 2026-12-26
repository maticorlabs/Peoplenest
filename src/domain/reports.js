import { toCsv } from '../core/csv.js';
import { addDays, formatMonth, isMonth, monthEnd } from '../core/dates.js';
import { AppError, invalid } from '../core/errors.js';
import { formatAmount } from '../core/money.js';
import { CATEGORIES } from './expenses.js';

/**
 * Every report is one table: columns with a kind, rows and totals. The page and the
 * CSV file are made from the same object, therefore their figures cannot differ.
 * Kinds: text, number, days (half days), minutes, money (minor units)
 */
export function createReports({ db, policy, settings, people, leave, attendance, audit }) {
  const column = (key, label, kind = 'number') => ({ key, label, kind });
  const NO_DEPARTMENT = 'No department';

  function totals(columns, rows) {
    return Object.fromEntries(columns.filter((entry) => entry.kind !== 'text').map(({ key }) => [key, rows.reduce((sum, row) => sum + (row[key] ?? 0), 0)]));
  }
  const months = (year) => Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);

  const reports = {
    headcount: {
      title: 'Headcount', period: 'year',
      build(year) {
        const today = policy.today();
        const first = `${year}-01-01`;
        const last = `${year}-12-31` < today ? `${year}-12-31` : today;
        const everybody = people.all();
        const present = (row, day) => row.hire_date <= day && (!row.last_day || row.last_day >= day);
        const groups = new Map();
        for (const row of everybody) {
          const counts = {
            people: Number(present(row, last)), full_time: Number(present(row, last) && row.employment_type === 'full_time'),
            part_time: Number(present(row, last) && row.employment_type === 'part_time'),
            other: Number(present(row, last) && !['full_time', 'part_time'].includes(row.employment_type)),
            joined: Number(row.hire_date >= first && row.hire_date <= last),
            // The last working day is the last day of the employment; the person has left on the day after.
            left: Number(Boolean(row.last_day) && row.last_day >= addDays(first, -1) && row.last_day < last),
          };
          const name = row.department ?? NO_DEPARTMENT;
          const group = groups.get(name) ?? { department: name, people: 0, full_time: 0, part_time: 0, other: 0, joined: 0, left: 0 };
          for (const key of Object.keys(counts)) group[key] += counts[key];
          groups.set(name, group);
        }
        const rows = [...groups.values()].filter((row) => row.people || row.joined || row.left).sort((a, b) => a.department.localeCompare(b.department));
        return {
          note: `People employed on the last day of the period, joined and left since 1 January ${year}.`,
          columns: [
            column('department', 'Department', 'text'), column('people', 'People'), column('full_time', 'Full time'), column('part_time', 'Part time'),
            column('other', 'Temporary and interns'), column('joined', 'Joined'), column('left', 'Left'),
          ],
          rows,
          series: { label: 'People at the end of the month', kind: 'number', points: months(year).filter((month) => `${month}-01` <= today)
            .map((month) => ({ label: month, value: everybody.filter((row) => present(row, monthEnd(month) < today ? monthEnd(month) : today)).length })) },
        };
      },
    },
    leave: {
      title: 'Leave', period: 'leave_year',
      build(year, actor) {
        const types = leave.types(actor);
        const { from, to } = leave.yearRange(year);
        const rows = [];
        for (const person of people.employedBetween(from, to)) {
          const who = { person: `${person.first_name} ${person.last_name}`, department: person.department ?? NO_DEPARTMENT };
          const balances = new Map(leave.balances(actor, person.id, year).map((entry) => [entry.type_id, entry]));
          for (const type of types) {
            const booked = leave.bookedInYear(person.id, type.id, year);
            const balance = balances.get(type.id);
            if (!balance && !booked.approved && !booked.pending) continue;
            rows.push({
              ...who, type: type.name, entitled: balance ? balance.entitled + balance.adjusted : null, carried: balance ? balance.carried : null,
              approved: booked.approved, pending: booked.pending, remaining: balance ? balance.remaining : null,
            });
          }
        }
        return {
          note: 'Days of the leave year. The entitlement contains corrections by HR.',
          columns: [
            column('person', 'Person', 'text'), column('department', 'Department', 'text'), column('type', 'Type', 'text'), column('entitled', 'Entitled', 'days'),
            column('carried', 'Carried over', 'days'), column('approved', 'Approved', 'days'), column('pending', 'Requested', 'days'), column('remaining', 'Remaining', 'days'),
          ],
          rows,
        };
      },
    },
    attendance: {
      title: 'Attendance', period: 'month',
      build(month) {
        const rows = people.employedBetween(`${month}-01`, monthEnd(month)).map((person) => {
          const { totals: sums } = attendance.timesheet(person, month);
          return {
            person: `${person.first_name} ${person.last_name}`, department: person.department ?? NO_DEPARTMENT, planned: sums.planned_until_today,
            worked: sums.worked, balance: sums.balance, missing: sums.missing, open: sums.open,
          };
        });
        return {
          note: 'Planned time until today, without leave and holidays.',
          columns: [
            column('person', 'Person', 'text'), column('department', 'Department', 'text'), column('planned', 'Planned', 'minutes'), column('worked', 'Worked', 'minutes'),
            column('balance', 'Difference', 'minutes'), column('missing', 'Days without entry'), column('open', 'Days without check-out'),
          ],
          rows,
        };
      },
    },
    payroll: {
      title: 'Payroll cost', period: 'year',
      build(year) {
        const rows = db.all(
          `SELECT r.month, count(p.id) AS people, sum(p.gross) AS gross, sum(p.deductions) AS deductions, sum(p.net) AS net
           FROM payroll_runs r JOIN payslips p ON p.run_id = r.id WHERE r.status = 'approved' AND r.month LIKE ? || '-%' GROUP BY r.id ORDER BY r.month`, String(year),
        ).map((row) => ({ ...row, month: formatMonth(row.month) }));
        return {
          note: 'Approved payrolls only. Costs that the employer pays in addition are not included.',
          columns: [
            column('month', 'Month', 'text'), column('people', 'Payslips'), column('gross', 'Gross', 'money'), column('deductions', 'Deductions', 'money'), column('net', 'Net', 'money'),
          ],
          rows,
          series: { label: 'Gross pay', kind: 'money', points: rows.map((row) => ({ label: row.month, value: row.gross })) },
        };
      },
    },
    expenses: {
      title: 'Expenses', period: 'year',
      build(year) {
        const rows = db.all(
          `SELECT category, count(*) AS entries, sum(CASE WHEN status = 'pending' THEN amount ELSE 0 END) AS pending,
                  sum(CASE WHEN status = 'approved' THEN amount ELSE 0 END) AS approved, sum(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS paid
           FROM expenses WHERE spent_on LIKE ? || '-%' AND status IN ('pending','approved','paid') GROUP BY category`, String(year),
        ).map((row) => ({ ...row, category: CATEGORIES[row.category] ?? row.category, total: row.pending + row.approved + row.paid }))
          .sort((a, b) => b.total - a.total);
        return {
          note: 'By the date of the expense. Rejected and withdrawn expenses are not included.',
          columns: [
            column('category', 'Category', 'text'), column('entries', 'Entries'), column('pending', 'Waiting', 'money'), column('approved', 'Approved, not paid', 'money'),
            column('paid', 'Paid', 'money'), column('total', 'Total', 'money'),
          ],
          rows,
        };
      },
    },
  };

  function periodOf(report, input) {
    if (report.period === 'month') {
      const month = input ?? policy.today().slice(0, 7);
      if (!isMonth(month)) throw invalid('Please choose a month.');
      return month;
    }
    const year = input === undefined ? (report.period === 'leave_year' ? leave.leaveYear() : Number(policy.today().slice(0, 4))) : Number(input);
    if (!Number.isInteger(year) || year < 2000 || year > 2199) throw invalid('Please choose a year.');
    return year;
  }

  const service = {
    list: (actor) => {
      policy.requireStaff(actor);
      return Object.entries(reports).map(([name, { title, period }]) => ({ name, title, period }));
    },
    read(actor, name, input) {
      policy.requireStaff(actor);
      if (!Object.hasOwn(reports, name)) throw new AppError(404, 'not_found', 'This report does not exist.');
      const report = reports[name];
      const period = periodOf(report, input);
      const result = report.build(period, actor);
      return { name, title: report.title, period_kind: report.period, period, currency: settings.get('currency'), ...result, totals: totals(result.columns, result.rows) };
    },
    csv(actor, name, input) {
      const report = service.read(actor, name, input);
      const show = (value, kind) => {
        if (value === null || value === undefined || kind === 'text') return value;
        if (kind === 'days') return value / 2;
        if (kind === 'minutes') return Math.round((value / 60) * 100) / 100;
        return kind === 'money' ? Number(formatAmount(value, report.currency).replaceAll(',', '')) : value;
      };
      const unit = { days: ' (days)', minutes: ' (hours)', money: ` (${report.currency})` };
      const line = (row) => report.columns.map(({ key, kind }) => show(row[key], kind));
      const total = { ...report.totals, [report.columns[0].key]: 'Total' };
      audit(actor, 'export', 'report', null, { changes: { report: [null, `${name} ${report.period}`] } });
      return {
        name: `${name}-${report.period}.csv`,
        content: toCsv(report.columns.map(({ label, kind }) => label + (unit[kind] ?? '')), [...report.rows.map(line), line(total)]),
      };
    },
  };
  return service;
}
