import { changesBetween } from '../core/audit.js';
import { toCsv } from '../core/csv.js';
import { addDays, formatDate, formatMonth, monthEnd, monthStart } from '../core/dates.js';
import { conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { formatAmount, formatMoney } from '../core/money.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';
import { calculatePayslip } from './payroll-rules.js';

const LARGEST = 1_000_000_000_000;
export const NOTICE = 'Peoplenest does not check statutory rules. Taxes and contributions follow only the components entered by the company.';
const COMPONENT = {
  name: v.text(60), kind: v.oneOf(['earning', 'deduction']), calc: v.oneOf(['fixed', 'percent_base', 'percent_gross', 'overtime_hour']),
  value: v.int(0, LARGEST), prorate: v.bool({ fallback: false }), active: v.bool({ fallback: true }),
};
const isPercent = (calc) => calc.startsWith('percent');
const PAY_FIELDS = ['kind', 'calc', 'value', 'prorate', 'active'];

export function createPayroll({ db, clock, settings, policy, people, attendance, leave, notifications, audit, hooks, locks }) {
  /** Nobody influences the own pay, except an administrator. */
  function requireForeign(actor, employeeId) {
    policy.requireStaff(actor);
    policy.requireLevel(actor, employeeId, 'full');
    if (employeeId === actor.employeeId && actor.role !== 'admin') throw forbidden('You cannot change your own pay. Please ask an administrator.');
  }

  function checkComponent(row) {
    if (row.kind === 'earning' && row.calc === 'percent_gross') throw invalidField('calc', 'Earnings can be a percentage of the base only.');
    if (row.kind === 'deduction' && row.calc === 'overtime_hour') throw invalidField('calc', 'Overtime can only be an earning.');
    if (isPercent(row.calc) && row.value > 100_000) throw invalidField('value', 'At most 1000 percent.');
  }
  const componentFlags = (row) => ({ ...row, prorate: Boolean(row.prorate), active: Boolean(row.active) });
  const component = (id) => {
    const row = db.get('SELECT * FROM pay_components WHERE id = ?', id);
    if (!row) throw notFound('This component');
    return componentFlags(row);
  };

  const run = (id) => {
    const row = db.get(
      `SELECT r.*, e.first_name || ' ' || e.last_name AS approved_by_name FROM payroll_runs r LEFT JOIN employees e ON e.id = r.approved_by WHERE r.id = ?`, id,
    );
    if (!row) throw notFound('This payroll');
    return row;
  };
  const draft = (id) => {
    const row = run(id);
    if (row.status !== 'draft') throw conflict(`The payroll of ${formatMonth(row.month)} is approved and cannot be changed any more.`, 'locked');
    return row;
  };
  /** For the audit log: readable whatever the calculation is. */
  const figure = (calc, value) => (value === null || value === undefined ? null : isPercent(calc) ? `${value / 100} %` : formatMoney(value, settings.get('currency')));
  /** Approved months without a payslip since the last one, although a salary is valid in them by now. */
  const missedMonths = (person, month) => db.all(
    `SELECT r.month FROM payroll_runs r WHERE r.status = 'approved' AND r.month < ?1
       AND r.month > coalesce((SELECT max(o.month) FROM payroll_runs o JOIN payslips p ON p.run_id = o.id WHERE p.employee_id = ?2 AND o.status = 'approved' AND o.month < ?1), '')
       AND r.month >= (SELECT min(substr(valid_from, 1, 7)) FROM salaries WHERE employee_id = ?2) AND r.month >= ?3 ORDER BY r.month`,
    month, person.id, person.hire_date.slice(0, 7),
  ).map((row) => row.month);
  const salariesOf = (employeeId) => db.all('SELECT id, basis, amount, valid_from FROM salaries WHERE employee_id = ? ORDER BY valid_from DESC', employeeId);

  function calculateFor(row, person) {
    const from = monthStart(row.month);
    const to = monthEnd(row.month);
    const timesheet = attendance.timesheet(person, row.month);
    const result = calculatePayslip({
      person, month: row.month, timesheet, salaries: salariesOf(person.id), absences: leave.approvedDays(person.id, from, to),
      components: db.all(
        `SELECT c.name, c.kind, c.calc, coalesce(e.value, c.value) AS value, c.prorate FROM employee_components e JOIN pay_components c ON c.id = e.component_id
         WHERE e.employee_id = ? AND c.active = 1 ORDER BY c.id`, person.id,
      ),
      extras: db.all('SELECT label, kind, amount FROM payroll_extras WHERE run_id = ? AND employee_id = ? ORDER BY id', row.id, person.id),
      workingDays: settings.get('working_days'), currency: settings.get('currency'),
    });
    const warnings = [];
    const warn = (condition, message, blocks = false) => { if (condition) warnings.push({ text: message, blocks }); };
    for (const missed of missedMonths(person, row.month)) warn(true, `There is no payslip for ${formatMonth(missed)}, because the salary was entered later. Please add the amount as a single line.`);
    warn(result.net < 0, 'The deductions are higher than the earnings.', true);
    warn(timesheet.days.some((day) => day.entries.some((entry) => entry.state === 'running')), 'The person is still checked in.', true);
    warn(result.without_salary > 0, `No salary is entered for ${result.without_salary} working days.`);
    const forgotten = timesheet.days.filter((day) => day.entries.some((entry) => entry.state === 'forgotten')).length;
    warn(forgotten > 0, `Check-out is missing on ${forgotten} days; this time is not counted.`);
    warn(timesheet.totals.missing > 0, `${timesheet.totals.missing} working days have neither time nor leave.`);
    warn(leave.pendingCount(person.id, from, to) > 0, 'A leave request of this month is still undecided.');
    warn(db.value("SELECT 1 FROM attendance_corrections WHERE employee_id = ? AND status = 'pending' AND work_date BETWEEN ? AND ?", person.id, from, to),
      'A time correction of this month is still undecided.');
    return { ...result, warnings };
  }

  /** With demo data loaded, payrolls contain the demo people only; they are removed together. */
  function employed(month) {
    const demo = db.value('SELECT 1 FROM demo_records LIMIT 1') === 1;
    return people.employedBetween(monthStart(month), monthEnd(month)).filter((person) => !demo || policy.isDemo(person.id));
  }

  /** Calculates everybody anew. Returns true when a figure differs from what was stored before. */
  function calculate(row) {
    const signature = () => JSON.stringify(db.all(
      `SELECT p.employee_id, p.net, p.warnings, l.kind, l.label, l.amount, l.explanation FROM payslips p LEFT JOIN payslip_lines l ON l.payslip_id = p.id
       WHERE p.run_id = ? ORDER BY p.employee_id, l.position`, row.id,
    ));
    const before = signature();
    db.run('DELETE FROM payslips WHERE run_id = ?', row.id);
    const to = monthEnd(row.month);
    for (const person of employed(row.month)) {
      if (!db.value('SELECT 1 FROM salaries WHERE employee_id = ? AND valid_from <= ?', person.id, to)) continue;
      const result = calculateFor(row, person);
      const id = db.insert('payslips', {
        run_id: row.id, employee_id: person.id, gross: result.gross, deductions: result.deductions, net: result.net,
        warnings: JSON.stringify(result.warnings),
        details: JSON.stringify({
          company: settings.get('company_name'), currency: settings.get('currency'), name: `${person.first_name} ${person.last_name}`, number: person.number,
          position: person.position, department: person.department, hire_date: person.hire_date, last_day: person.last_day, bank_account: person.bank_account, ...result.work,
        }),
      });
      for (const [position, line] of result.lines.entries()) db.insert('payslip_lines', { payslip_id: id, position, ...line });
    }
    db.update('payroll_runs', row.id, { calculated_at: clock.now() });
    return signature() !== before;
  }

  const withoutSalary = (month) => employed(month)
    .filter((person) => !db.value('SELECT 1 FROM salaries WHERE employee_id = ? AND valid_from <= ?', person.id, monthEnd(month)))
    .map((person) => ({ id: person.id, name: `${person.first_name} ${person.last_name}` }));

  const slipView = (row) => ({
    id: row.id, employee_id: row.employee_id, month: row.month, status: row.status, gross: row.gross, deductions: row.deductions, net: row.net,
    approved_at: row.approved_at, notice: NOTICE, ...JSON.parse(row.details),
    lines: db.all('SELECT kind, label, explanation, amount FROM payslip_lines WHERE payslip_id = ? ORDER BY position', row.id),
  });
  const SLIP = 'SELECT p.*, r.month, r.status, r.approved_at FROM payslips p JOIN payroll_runs r ON r.id = p.run_id';

  const service = {
    components(actor) {
      policy.requireStaff(actor);
      return db.all('SELECT c.*, (SELECT count(*) FROM employee_components e WHERE e.component_id = c.id) AS people FROM pay_components c ORDER BY c.active DESC, c.kind DESC, c.id').map(componentFlags);
    },
    createComponent(actor, input) {
      policy.requireStaff(actor);
      const row = parse(COMPONENT, input);
      checkComponent(row);
      return db.tx(() => {
        if (db.idByName('pay_components', 'name', row.name)) throw invalidField('name', 'This name is already used.');
        const id = db.insert('pay_components', row);
        audit(actor, 'create', 'pay_component', id, { changes: { ...changesBetween(null, row), value: [null, figure(row.calc, row.value)] } });
        return id;
      });
    },
    changeComponent(actor, id, input) {
      policy.requireStaff(actor);
      const values = parse(COMPONENT, input, { partial: true });
      db.tx(() => {
        const before = component(id);
        checkComponent({ ...before, ...values });
        const own = actor.role !== 'admin' && db.get('SELECT value FROM employee_components WHERE component_id = ? AND employee_id = ?', id, actor.employeeId);
        if (own && PAY_FIELDS.some((key) => key in values && values[key] !== before[key] && !(key === 'value' && own.value !== null))) {
          throw forbidden('This component is part of your own pay. Please ask an administrator.');
        }
        if (values.calc && isPercent(values.calc) !== isPercent(before.calc) && db.value('SELECT 1 FROM employee_components WHERE component_id = ? AND value IS NOT NULL', id)) {
          throw conflict('Some people have an individual value for this component. Please create a new component instead.');
        }
        if (values.name && ![undefined, id].includes(db.idByName('pay_components', 'name', values.name))) throw invalidField('name', 'This name is already used.');
        db.update('pay_components', id, values);
        const changes = changesBetween(before, values);
        if (changes.value || changes.calc) changes.value = [figure(before.calc, before.value), figure(values.calc ?? before.calc, values.value ?? before.value)];
        audit(actor, 'change', 'pay_component', id, { changes });
      });
    },

    /** Salary history and assigned components; managers have no access. */
    payOf(actor, employeeId) {
      const level = policy.requireLevel(actor, employeeId, 'full', 'self');
      return {
        salaries: salariesOf(employeeId),
        components: db.all(
          `SELECT c.id, c.name, c.kind, c.calc, c.active, e.value AS own_value, coalesce(e.value, c.value) AS value
           FROM employee_components e JOIN pay_components c ON c.id = e.component_id WHERE e.employee_id = ? ORDER BY c.id`, employeeId,
        ),
        can_change: level === 'full' && isStaff(actor) && (employeeId !== actor.employeeId || actor.role === 'admin'),
      };
    },
    setSalary(actor, employeeId, input) {
      requireForeign(actor, employeeId);
      const row = parse({ basis: v.oneOf(['monthly', 'hourly']), amount: v.int(0, LARGEST), valid_from: v.date() }, input);
      return db.tx(() => {
        locks.require(employeeId, row.valid_from, '9999-12-31');
        const before = db.get('SELECT * FROM salaries WHERE employee_id = ? AND valid_from = ?', employeeId, row.valid_from);
        if (before) db.update('salaries', before.id, row);
        const id = before?.id ?? db.insert('salaries', { ...row, employee_id: employeeId, created_at: clock.now() });
        audit(actor, before ? 'change' : 'create', 'salary', id, { employeeId, changes: before ? changesBetween(before, row) : changesBetween(null, row) });
        return id;
      });
    },
    removeSalary(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM salaries WHERE id = ?', id);
        if (!row) throw notFound('This salary');
        requireForeign(actor, row.employee_id);
        locks.require(row.employee_id, row.valid_from, '9999-12-31');
        db.run('DELETE FROM salaries WHERE id = ?', id);
        audit(actor, 'delete', 'salary', id, { employeeId: row.employee_id, changes: { amount: [row.amount, null], valid_from: [row.valid_from, null] } });
      });
    },
    assignComponent(actor, employeeId, input) {
      requireForeign(actor, employeeId);
      const { component_id: componentId, assigned, value } = parse({ component_id: v.id(), assigned: v.bool(), value: v.int(0, LARGEST, { optional: true }) }, input);
      db.tx(() => {
        const row = component(componentId);
        checkComponent({ ...row, value: value ?? row.value });
        const before = db.get('SELECT * FROM employee_components WHERE employee_id = ? AND component_id = ?', employeeId, componentId);
        db.run('DELETE FROM employee_components WHERE employee_id = ? AND component_id = ?', employeeId, componentId);
        if (assigned) db.insert('employee_components', { employee_id: employeeId, component_id: componentId, value });
        const show = (present, amount) => (present ? figure(row.calc, amount ?? row.value) : null);
        audit(actor, 'change', 'pay_assignment', componentId, { employeeId, changes: { [row.name]: [show(before, before?.value), show(assigned, value)] } });
      });
    },

    runs(actor) {
      policy.requireStaff(actor);
      return db.all(
        `SELECT r.id, r.month, r.status, r.calculated_at, r.approved_at, count(p.id) AS people, coalesce(sum(p.gross), 0) AS gross, coalesce(sum(p.net), 0) AS net
         FROM payroll_runs r LEFT JOIN payslips p ON p.run_id = r.id GROUP BY r.id ORDER BY r.month DESC`,
      );
    },
    create(actor, input) {
      policy.requireStaff(actor);
      const { month } = parse({ month: v.month() }, input);
      if (month > policy.today().slice(0, 7)) throw invalidField('month', 'A future month cannot be calculated yet.');
      return db.tx(() => {
        if (db.value('SELECT 1 FROM payroll_runs WHERE month = ?', month)) throw conflict(`There is already a payroll for ${formatMonth(month)}.`);
        const id = db.insert('payroll_runs', { month, status: 'draft', calculated_at: clock.now() });
        calculate(run(id));
        if (db.value('SELECT 1 FROM demo_records LIMIT 1')) db.run("INSERT OR IGNORE INTO demo_records (table_name, record_id) VALUES ('payroll_runs', ?)", id);
        audit(actor, 'create', 'payroll', id, { changes: { month: [null, month] } });
        return id;
      });
    },
    read(actor, id) {
      policy.requireStaff(actor);
      const row = run(id);
      return {
        ...row, approvable: row.status === 'draft' && policy.today() > monthEnd(row.month), approvable_from: addDays(monthEnd(row.month), 1), notice: NOTICE,
        currency: settings.get('currency'), without_salary: row.status === 'draft' ? withoutSalary(row.month) : [],
        payslips: db.all(
          `SELECT p.id, p.employee_id, p.gross, p.deductions, p.net, p.warnings, e.first_name || ' ' || e.last_name AS name, e.number
           FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.run_id = ? ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE`, id,
        ).map((slip) => ({ ...slip, warnings: JSON.parse(slip.warnings) })),
        extras: db.all('SELECT id, employee_id, label, kind, amount FROM payroll_extras WHERE run_id = ? ORDER BY id', id),
      };
    },
    recalculate(actor, id) {
      policy.requireStaff(actor);
      return db.tx(() => ({ changed: calculate(draft(id)) }));
    },
    addExtra(actor, id, input) {
      const row = parse({ employee_id: v.id(), label: v.text(80), kind: v.oneOf(['earning', 'deduction']), amount: v.int(1, LARGEST) }, input);
      requireForeign(actor, row.employee_id);
      return db.tx(() => {
        const current = draft(id);
        if (!db.value('SELECT 1 FROM payslips WHERE run_id = ? AND employee_id = ?', id, row.employee_id)) throw notFound('A payslip of this person');
        const extra = db.insert('payroll_extras', { ...row, run_id: id });
        calculate(current);
        audit(actor, 'create', 'payroll_line', extra, { employeeId: row.employee_id, changes: { [`${row.label} (${row.kind})`]: [null, row.amount], month: [current.month, current.month] } });
        return extra;
      });
    },
    removeExtra(actor, extraId) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM payroll_extras WHERE id = ?', extraId);
        if (!row) throw notFound('This line');
        requireForeign(actor, row.employee_id);
        const current = draft(row.run_id);
        db.run('DELETE FROM payroll_extras WHERE id = ?', extraId);
        calculate(current);
        audit(actor, 'delete', 'payroll_line', extraId, { employeeId: row.employee_id, changes: { [row.label]: [row.amount, null] } });
      });
    },
    /** Calculates once more; if anything has changed since the last look, the approval waits. */
    approve(actor, id) {
      policy.requireStaff(actor);
      return db.tx(() => {
        const row = draft(id);
        const end = monthEnd(row.month);
        if (policy.today() <= end) throw conflict(`${formatMonth(row.month)} can be approved from ${formatDate(addDays(end, 1))}, because times and leave can still change until then.`);
        if (calculate(row)) return { approved: false, message: 'Times, leave or salaries have changed since the last calculation. Please check the new figures and approve again.' };
        const slips = db.all('SELECT id, employee_id, warnings FROM payslips WHERE run_id = ?', id);
        if (!slips.length) throw conflict('There are no payslips. Please enter salaries first.');
        const blocked = slips.filter((slip) => JSON.parse(slip.warnings).some((warning) => warning.blocks));
        if (blocked.length) throw conflict(`Please solve the marked problems first (${blocked.length} ${blocked.length === 1 ? 'person' : 'people'}).`, 'blocked');
        db.update('payroll_runs', id, { status: 'approved', approved_by: actor.employeeId, approved_at: clock.now() });
        audit(actor, 'approve', 'payroll', id, { changes: { month: [null, row.month], payslips: [null, slips.length] } });
        notifications.send(slips.map((slip) => slip.employee_id), {
          kind: 'payslip', link: '/pay', text: text('notice.payslip', { month: formatMonth(row.month) }), hint: text('notice.payslip_hint'),
        });
        return { approved: true };
      });
    },
    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = draft(id);
        db.run('DELETE FROM payroll_runs WHERE id = ?', id);
        audit(actor, 'delete', 'payroll', id, { changes: { month: [row.month, null] } });
      });
    },
    csv(actor, id) {
      policy.requireStaff(actor);
      const { month } = run(id);
      const currency = settings.get('currency');
      const amount = (value) => Number(formatAmount(value, currency).replaceAll(',', ''));
      const rows = db.all(`${SLIP} WHERE p.run_id = ?`, id).map((row) => {
        const details = JSON.parse(row.details);
        return [details.number, details.name, details.department, details.bank_account, amount(row.gross), amount(row.deductions), amount(row.net), currency];
      });
      audit(actor, 'export', 'payroll', id, { changes: { month: [month, month] } });
      return { name: `payroll-${month}.csv`, content: toCsv(['number', 'name', 'department', 'bank_account', 'gross', 'deductions', 'net', 'currency'], rows) };
    },

    /** Own payslips of approved months. */
    ownSlips: (employeeId) => db.all(`${SLIP} WHERE p.employee_id = ? AND r.status = 'approved' ORDER BY r.month DESC`, employeeId)
      .map(({ id, month, gross, deductions, net }) => ({ id, month, gross, deductions, net })),
    slip(actor, id) {
      const row = db.get(`${SLIP} WHERE p.id = ?`, id);
      const allowed = row && (isStaff(actor) || (row.employee_id === actor.employeeId && row.status === 'approved'));
      if (!allowed) throw notFound('This payslip');
      return slipView(row);
    },
    /** For the short-lived link; the caller has checked the token. */
    slipForLink(id) {
      const row = db.get(`${SLIP} WHERE p.id = ? AND r.status = 'approved'`, id);
      return row ? slipView(row) : null;
    },
  };

  // Dates that were used for an approved payroll stay as they are.
  hooks.employeeChanging.push((actor, before, after) => {
    if (before.weekly_minutes !== after.weekly_minutes && after.id === actor.employeeId && actor.role !== 'admin') {
      throw forbidden('You cannot change your own working time, because it influences your pay. Please ask an administrator.');
    }
    if ((before.hire_date !== after.hire_date || before.last_day !== after.last_day) && after.id === actor.employeeId && actor.role !== 'admin') {
      throw forbidden('You cannot change your own first or last day, because they influence your pay and leave. Please ask an administrator.');
    }
    if (before.hire_date !== after.hire_date) {
      const [from, to] = [before.hire_date, after.hire_date].sort();
      locks.require(after.id, from, addDays(to, -1));
    }
    if (before.last_day !== after.last_day) {
      const [from, to] = [before.last_day ?? '9999-12-30', after.last_day ?? '9999-12-30'].sort();
      locks.require(after.id, addDaysSafe(from, 1), to);
    }
  });
  hooks.settingsChanged.push((_actor, before, after) => {
    if (before.working_days.join() !== after.working_days.join() && db.value("SELECT 1 FROM payroll_runs WHERE status = 'draft'")) {
      throw conflict('Please approve or delete the open payroll before changing the working days.');
    }
  });
  return service;
}

const addDaysSafe = (date, days) => (date >= '9999-01-01' ? date : addDays(date, days));
