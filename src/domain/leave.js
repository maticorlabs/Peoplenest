import { changesBetween } from '../core/audit.js';
import { addDays, daysBetween, daysLabel, formatDate, formatHalfDays, formatRange, isDate, isMonth, monthEnd, monthStart } from '../core/dates.js';
import { conflict, forbidden, invalid, invalidField, notFound } from '../core/errors.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';
import { countLeave, entitlementFor, leaveYearOf, leaveYearRange, slots } from './leave-rules.js';

const TYPE = {
  name: v.text(60), paid: v.bool(), tracks_balance: v.bool(),
  entitlement: v.int(0, 732, { fallback: 0 }), carry_max: v.int(0, 732, { fallback: 0 }), active: v.bool({ fallback: true }),
};
const PARTS = ['full', 'am', 'pm'];
const REQUEST = {
  type_id: v.id(), start_date: v.date(), end_date: v.date(), start_part: v.oneOf(PARTS, { fallback: 'full' }),
  end_part: v.oneOf(PARTS, { fallback: 'full' }), note: v.text(500, { optional: true, lines: true }),
};
const DAYS_BACK = 60;
const flags = (row) => ({ ...row, paid: Boolean(row.paid), tracks_balance: Boolean(row.tracks_balance), active: Boolean(row.active) });

/** Text for the length and position of a request, for example "3-5 Mar 2026, 2.5 days" */
export function describePeriod(row) {
  let when = formatRange(row.start_date, row.end_date);
  if (row.start_date === row.end_date && row.start_part !== 'full') when += row.start_part === 'am' ? ' (morning)' : ' (afternoon)';
  else if (row.start_date !== row.end_date) {
    if (row.start_part === 'pm') when += ', first day afternoon only';
    if (row.end_part === 'am') when += ', last day morning only';
  }
  return `${when}, ${daysLabel(row.half_days)}`;
}

export function createLeave({ db, clock, settings, policy, people, notifications, audit, hooks, locks, approvals }) {
  const startMonth = () => settings.get('leave_year_start');
  const currentYear = () => leaveYearOf(policy.today(), startMonth());
  const isHoliday = (date) => db.value('SELECT 1 FROM holidays WHERE date = ?', date) === 1;
  const count = (period) => countLeave(period, { workingDays: settings.get('working_days'), isHoliday, startMonth: startMonth() });

  const typeOf = (id) => {
    const row = db.get('SELECT * FROM leave_types WHERE id = ?', id);
    if (!row) throw notFound('This type of leave');
    return flags(row);
  };

  // --- Balances -----------------------------------------------------------------------------

  /** Nothing is known about years before Peoplenest was introduced or before the person joined. */
  const firstYear = (person) => Math.max(settings.get('leave_first_year'), leaveYearOf(person.hire_date, startMonth()));

  function entitled(person, type, year) {
    const fixed = db.value('SELECT entitled FROM leave_entitlements WHERE employee_id = ? AND type_id = ? AND year = ?', person.id, type.id, year);
    return fixed ?? entitlementFor(type.entitlement, year, startMonth(), person.hire_date);
  }

  function balance(person, type, year) {
    const first = firstYear(person);
    let carried = 0;
    let result = null;
    for (let current = Math.min(first, year); current <= year; current++) {
      const adjusted = db.value('SELECT coalesce(sum(half_days), 0) FROM leave_adjustments WHERE employee_id = ? AND type_id = ? AND year = ?', person.id, type.id, current);
      const sums = service.bookedInYear(person.id, type.id, current);
      const base = current < first ? 0 : entitled(person, type, current);
      const remaining = base + carried + adjusted - sums.approved - sums.pending;
      result = { year: current, entitled: base, carried, adjusted, approved: sums.approved, pending: sums.pending, remaining };
      const limit = db.value('SELECT carry_max FROM leave_carry_limits WHERE type_id = ? AND year = ?', type.id, current) ?? type.carry_max;
      carried = Math.min(limit, Math.max(0, remaining));
    }
    return result;
  }

  /** A booking may also use up days that were already planned as carried into later years. */
  function requireBalance(person, type, years) {
    if (!type.tracks_balance) return;
    const affected = [...years.keys()];
    const last = db.value(
      `SELECT max(y.year) FROM leave_request_years y JOIN leave_requests r ON r.id = y.request_id
       WHERE r.employee_id = ? AND r.type_id = ? AND r.status IN ('pending','approved')`, person.id, type.id,
    ) ?? 0;
    for (let year = Math.min(...affected); year <= Math.max(last, ...affected); year++) {
      const now = balance(person, type, year);
      if (now.remaining >= 0) continue;
      const own = years.get(year) ?? 0;
      const available = Math.max(0, now.remaining + own);
      throw conflict(own
        ? `Not enough ${type.name.toLowerCase()} in ${year}: ${daysLabel(available)} available, ${daysLabel(own)} needed.`
        : `Not possible: ${type.name.toLowerCase()} already planned for ${year} relies on days carried over from this year.`, 'balance');
    }
  }

  // --- Requests -----------------------------------------------------------------------------

  function normalise(input) {
    const row = parse(REQUEST, input);
    if (row.end_date < row.start_date) throw invalidField('end_date', 'The end must not be before the beginning.');
    if (daysBetween(row.start_date, row.end_date) > 366) throw invalidField('end_date', 'At most one year at once.');
    if (row.start_date === row.end_date) {
      if (row.start_part === 'full' && row.end_part !== 'full') row.start_part = row.end_part;
      row.end_part = row.start_part;
    } else {
      if (row.start_part === 'am') throw invalidField('start_part', 'On the first of several days only the whole day or the afternoon is possible.');
      if (row.end_part === 'pm') throw invalidField('end_part', 'On the last of several days only the whole day or the morning is possible.');
    }
    return row;
  }

  /** Leave that influences pay must not change after the payroll was approved. */
  function requireOpenPayroll(employeeId, type, from, to) {
    if (!type.paid || locks.paidHourly(employeeId, from) || locks.paidHourly(employeeId, to)) locks.require(employeeId, from, to);
  }

  function checked(person, input, { staff }) {
    const row = normalise(input);
    const type = typeOf(row.type_id);
    if (!type.active) throw invalidField('type_id', 'This type of leave is not offered any more.');
    const today = policy.today();
    if (row.start_date < person.hire_date) throw invalidField('start_date', `The employment begins on ${formatDate(person.hire_date)}.`);
    if (person.last_day && row.end_date > person.last_day) throw invalidField('end_date', `The employment ends on ${formatDate(person.last_day)}.`);
    if (!staff && row.start_date < addDays(today, -DAYS_BACK)) throw invalidField('start_date', `Leave more than ${DAYS_BACK} days ago can only be entered by HR.`);
    const next = leaveYearRange(currentYear() + 1, startMonth());
    if (row.end_date > next.to) throw invalidField('end_date', `Leave can be requested until ${formatDate(next.to)}.`);
    if (leaveYearOf(row.start_date, startMonth()) < settings.get('leave_first_year')) {
      throw invalidField('start_date', 'This date is before the introduction of Peoplenest.');
    }
    const { total, years } = count(row);
    if (!total) throw invalid('There is no working day in this period, so no leave is needed.');
    const { start, end } = slots(row);
    const other = db.get(
      `SELECT * FROM leave_requests WHERE employee_id = ? AND status IN ('pending','approved') AND start_slot <= ? AND end_slot >= ? LIMIT 1`,
      person.id, end, start,
    );
    if (other) throw conflict(`There is already leave in this period: ${describePeriod(other)}.`, 'overlap');
    requireOpenPayroll(person.id, type, row.start_date, row.end_date);
    return { row: { ...row, start_slot: start, end_slot: end, half_days: total }, type, years };
  }

  const saveYears = (id, years) => {
    db.run('DELETE FROM leave_request_years WHERE request_id = ?', id);
    for (const [year, halves] of years) if (halves) db.insert('leave_request_years', { request_id: id, year, half_days: halves });
  };

  const SELECT = `
    SELECT r.*, t.name AS type, e.first_name || ' ' || e.last_name AS person, d.first_name || ' ' || d.last_name AS decided_by_name
    FROM leave_requests r JOIN leave_types t ON t.id = r.type_id JOIN employees e ON e.id = r.employee_id LEFT JOIN employees d ON d.id = r.decided_by`;
  const present = ({ start_slot, end_slot, decided_by, channel, ...row }) => ({ ...row, ref: `L${row.id}`, period: describePeriod(row) });
  const find = (id) => db.get(`${SELECT} WHERE r.id = ?`, id);

  function visible(actor, id) {
    const row = find(id);
    if (!row || policy.level(actor, row.employee_id) === 'none') throw notFound('This request');
    return row;
  }

  /** Colleagues of the same department who are away at the same time. */
  const alsoAway = (row) => db.all(
    `SELECT DISTINCT e.first_name || ' ' || e.last_name AS name FROM leave_requests r JOIN employees e ON e.id = r.employee_id
     JOIN employees me ON me.id = ? WHERE r.status = 'approved' AND r.employee_id <> me.id AND e.department_id = me.department_id
       AND r.start_slot <= ? AND r.end_slot >= ? ORDER BY 1 LIMIT 10`, row.employee_id, row.end_slot, row.start_slot,
  ).map((entry) => entry.name);

  /** Recalculates requests after holidays or working days have changed. */
  function recalculate(actor, rows) {
    for (const row of rows) {
      if (locks.lockedMonth(row.employee_id, row.start_date, row.end_date)) continue;
      const { total, years } = count(row);
      if (total === row.half_days) continue;
      if (total) {
        db.update('leave_requests', row.id, { half_days: total });
        saveYears(row.id, years);
      } else {
        db.update('leave_requests', row.id, { status: 'cancelled', cancelled_at: clock.now() });
      }
      audit(actor, 'recalculated', 'leave', row.id, { employeeId: row.employee_id, changes: { half_days: [row.half_days, total] } });
      notifications.send([row.employee_id], {
        kind: 'leave', link: '/leave',
        text: total ? text('notice.leave.recalculated', { period: describePeriod({ ...row, half_days: total }) })
          : text('notice.leave.not_needed', { period: formatRange(row.start_date, row.end_date) }),
      });
    }
  }

  const service = {
    leaveYear: currentYear,
    yearRange: (year) => leaveYearRange(year, startMonth()),
    bookedInYear: (employeeId, typeId, year) => db.get(
      `SELECT coalesce(sum(CASE WHEN r.status = 'approved' THEN y.half_days END), 0) AS approved, coalesce(sum(CASE WHEN r.status = 'pending' THEN y.half_days END), 0) AS pending
       FROM leave_request_years y JOIN leave_requests r ON r.id = y.request_id WHERE r.employee_id = ? AND r.type_id = ? AND y.year = ? AND r.status IN ('approved','pending')`,
      employeeId, typeId, year,
    ),
    describePeriod,

    types: (actor) => db.all('SELECT * FROM leave_types ORDER BY active DESC, id').map(flags).filter((type) => type.active || isStaff(actor)),
    createType(actor, input) {
      policy.requireStaff(actor);
      const row = parse(TYPE, input);
      return db.tx(() => {
        if (db.idByName('leave_types', 'name', row.name)) throw invalidField('name', 'This name is already used.');
        const id = db.insert('leave_types', row);
        audit(actor, 'create', 'leave_type', id, { changes: changesBetween(null, row) });
        return id;
      });
    },
    changeType(actor, id, input) {
      policy.requireStaff(actor);
      const values = parse(TYPE, input, { partial: true });
      db.tx(() => {
        const before = typeOf(id);
        if (values.name && ![undefined, id].includes(db.idByName('leave_types', 'name', values.name))) throw invalidField('name', 'This name is already used.');
        const used = db.value('SELECT 1 FROM leave_requests WHERE type_id = ? LIMIT 1', id);
        if (used && values.paid !== undefined && values.paid !== before.paid) {
          throw conflict('Whether this leave is paid cannot be changed, because it has already been used. Please create a new type.');
        }
        if (values.entitlement !== undefined && values.entitlement !== before.entitlement) {
          // Past years keep the entitlement that was valid at that time.
          for (const person of people.all()) {
            for (let year = firstYear(person); year < currentYear(); year++) {
              db.run('INSERT OR IGNORE INTO leave_entitlements (employee_id, type_id, year, entitled) VALUES (?, ?, ?, ?)',
                person.id, id, year, entitlementFor(before.entitlement, year, startMonth(), person.hire_date));
            }
          }
        }
        if (values.carry_max !== undefined && values.carry_max !== before.carry_max) {
          // The same for days that were already carried over.
          for (let year = settings.get('leave_first_year'); year < currentYear(); year++) db.run('INSERT OR IGNORE INTO leave_carry_limits (type_id, year, carry_max) VALUES (?, ?, ?)', id, year, before.carry_max);
        }
        db.update('leave_types', id, values);
        audit(actor, 'change', 'leave_type', id, { changes: changesBetween(before, values) });
      });
    },

    balances(actor, employeeId, year = currentYear()) {
      policy.requireLevel(actor, employeeId, 'full', 'team', 'self');
      const person = people.find(employeeId);
      if (!Number.isInteger(year) || year < settings.get('leave_first_year') || year > currentYear() + 1) throw invalid('This leave year is not available.');
      return db.all('SELECT * FROM leave_types WHERE tracks_balance = 1 AND active = 1 ORDER BY id').map(flags)
        .map((type) => ({ type_id: type.id, type: type.name, ...balance(person, type, year) }));
    },
    adjustments(actor, employeeId) {
      policy.requireLevel(actor, employeeId, 'full', 'team', 'self');
      return db.all(
        `SELECT a.id, a.type_id, t.name AS type, a.year, a.half_days, a.reason, a.created_at FROM leave_adjustments a
         JOIN leave_types t ON t.id = a.type_id WHERE a.employee_id = ? ORDER BY a.id DESC`, employeeId,
      );
    },
    mayAdjust: (actor, employeeId) => isStaff(actor) && (employeeId !== actor.employeeId || policy.canDecide(actor, employeeId)),
    adjust(actor, employeeId, input) {
      policy.requireStaff(actor);
      policy.requireLevel(actor, employeeId, 'full');
      const row = parse({ type_id: v.id(), year: v.int(2000, 2199), half_days: v.int(-366, 366), reason: v.text(300) }, input);
      if (!row.half_days) throw invalidField('half_days', 'Please enter a number other than 0.');
      if (employeeId === actor.employeeId && !policy.canDecide(actor, employeeId)) throw forbidden('You cannot correct your own balance.');
      if (row.year < settings.get('leave_first_year') || row.year > currentYear() + 1) throw invalidField('year', 'This leave year is not available.');
      return db.tx(() => {
        const type = typeOf(row.type_id);
        if (!type.tracks_balance) throw invalidField('type_id', 'This type of leave has no balance.');
        const id = db.insert('leave_adjustments', { ...row, employee_id: employeeId, created_by: actor.employeeId, created_at: clock.now() });
        audit(actor, 'adjust', 'leave_balance', id, { employeeId, changes: { [`${type.name} ${row.year}`]: [null, formatHalfDays(row.half_days)], reason: [null, row.reason] } });
        return id;
      });
    },

    /** Calculation for the form and for the WhatsApp summary; nothing is saved. */
    preview(actor, input) {
      const { employee_id: other, ...values } = input ?? {};
      const employeeId = other ?? actor.employeeId;
      if (employeeId !== actor.employeeId) policy.requireStaff(actor);
      policy.requireLevel(actor, employeeId, 'full', 'self');
      const person = people.find(employeeId);
      const { row, type, years } = checked(person, values, { staff: isStaff(actor) });
      const rest = type.tracks_balance ? [...years].map(([year, halves]) => ({ year, remaining: balance(person, type, year).remaining - halves })) : [];
      return { half_days: row.half_days, type: type.name, period: describePeriod(row), balance_after: rest };
    },

    /** HR may enter leave for others; that is approved at once. */
    request(actor, input) {
      const { employee_id: other, ...values } = input ?? {};
      const employeeId = other ?? actor.employeeId;
      const forOther = employeeId !== actor.employeeId;
      if (forOther) policy.requireStaff(actor);
      policy.requireLevel(actor, employeeId, 'full', 'self');
      return db.tx(() => {
        const person = people.find(employeeId);
        const { row, type, years } = checked(person, values, { staff: isStaff(actor) });
        const now = clock.now();
        const id = db.insert('leave_requests', {
          ...row, employee_id: employeeId, status: forOther ? 'approved' : 'pending', channel: actor.channel, created_at: now,
          ...(forOther ? { decided_by: actor.employeeId, decided_at: now } : {}),
        });
        saveYears(id, years);
        requireBalance(person, type, years);
        audit(actor, forOther ? 'entered' : 'request', 'leave', id, { employeeId, changes: { type: [null, type.name], period: [null, describePeriod(row)] } });
        const values2 = { ref: `L${id}`, person: `${person.first_name} ${person.last_name}`, type: type.name, period: describePeriod(row) };
        if (forOther) {
          notifications.send([employeeId], { kind: 'leave', link: '/leave', text: text('notice.leave.entered', values2) });
        } else {
          notifications.send(policy.askedPeople(employeeId), {
            kind: 'request', link: '/', exceptId: employeeId, text: text('notice.leave.request', values2), hint: text('notice.decide_hint', { ref: `L${id}` }),
          });
        }
        return id;
      });
    },

    decide(actor, id, input) {
      const { approve, note } = parse({ approve: v.bool(), note: v.text(500, { optional: true, lines: true }) }, input);
      return db.tx(() => {
        const row = visible(actor, id);
        if (!policy.canDecide(actor, row.employee_id)) throw forbidden('You cannot decide on your own request.');
        if (row.status !== 'pending') throw conflict(`This request has already been ${row.status}${row.decided_by_name ? ` by ${row.decided_by_name}` : ''}.`, 'decided');
        if (!approve && !note) throw invalidField('note', 'Please give a reason.');
        const type = typeOf(row.type_id);
        if (approve) requireOpenPayroll(row.employee_id, type, row.start_date, row.end_date);
        const { changes } = db.run(
          `UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'pending'`,
          approve ? 'approved' : 'rejected', actor.employeeId, clock.now(), note, id,
        );
        if (!changes) throw conflict('This request has already been decided.', 'decided');
        if (approve) {
          const years = new Map(db.all('SELECT year, half_days FROM leave_request_years WHERE request_id = ?', id).map((entry) => [entry.year, entry.half_days]));
          requireBalance(people.find(row.employee_id), type, years);
        }
        const own = row.employee_id === actor.employeeId;
        audit(actor, own ? 'self-approved' : approve ? 'approve' : 'reject', 'leave', id, { employeeId: row.employee_id, changes: { status: ['pending', approve ? 'approved' : 'rejected'] } });
        notifications.send([row.employee_id], {
          kind: 'decision', link: '/leave', exceptId: own ? actor.employeeId : null,
          text: text(approve ? 'notice.leave.approved' : 'notice.leave.rejected', { period: describePeriod(row), type: row.type, by: actor.name, note: note ? ` Note: ${note}` : '' }),
        });
        return { person: row.person, type: row.type, period: describePeriod(row), status: approve ? 'approved' : 'rejected' };
      });
    },

    cancel(actor, id) {
      return db.tx(() => {
        const row = visible(actor, id);
        const own = row.employee_id === actor.employeeId;
        if (!own && !policy.canDecide(actor, row.employee_id)) throw notFound('This request');
        if (!['pending', 'approved'].includes(row.status)) throw conflict(`This request has already been ${row.status}.`);
        if (row.status === 'approved') {
          if (own && !policy.canDecide(actor, row.employee_id) && row.start_date <= policy.today()) {
            throw forbidden('This leave has already begun. Please ask your manager or HR to change it.');
          }
          requireOpenPayroll(row.employee_id, typeOf(row.type_id), row.start_date, row.end_date);
        }
        const { changes } = db.run("UPDATE leave_requests SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = ?", clock.now(), id, row.status);
        if (!changes) throw conflict('This request has just been changed. Please look again.');
        audit(actor, 'cancel', 'leave', id, { employeeId: row.employee_id, changes: { status: [row.status, 'cancelled'] } });
        const values = { ref: `L${id}`, person: row.person, type: row.type, period: describePeriod(row), by: actor.name };
        if (own) notifications.send(policy.askedPeople(row.employee_id), { kind: 'leave', link: '/calendar', exceptId: actor.employeeId, text: text('notice.leave.cancelled', values) });
        else notifications.send([row.employee_id], { kind: 'leave', link: '/leave', text: text('notice.leave.cancelled_by', values) });
        return { period: describePeriod(row), type: row.type };
      });
    },

    /** Requests of one person, newest first. */
    list(actor, employeeId, year = null) {
      policy.requireLevel(actor, employeeId, 'full', 'team', 'self');
      const { from, to } = year ? leaveYearRange(year, startMonth()) : { from: '0000', to: '9999' };
      return db.all(`${SELECT} WHERE r.employee_id = ? AND r.end_date >= ? AND r.start_date <= ? ORDER BY r.start_date DESC, r.id DESC LIMIT 300`, employeeId, from, to)
        .map((row) => ({ ...present(row), can_cancel: ['pending', 'approved'].includes(row.status) && (row.status === 'pending' || row.start_date > policy.today() || policy.canDecide(actor, employeeId)) }));
    },
    pending(actor) {
      const team = policy.decidesFor(actor);
      return db.all(`${SELECT} WHERE r.status = 'pending' ORDER BY r.start_date, r.id`)
        .filter((row) => (team === null || team.includes(row.employee_id)) && policy.canDecide(actor, row.employee_id))
        .map((row) => {
          const type = typeOf(row.type_id);
          const year = leaveYearOf(row.start_date, startMonth());
          return {
            id: row.id, kind: 'leave', employee_id: row.employee_id, person: row.person, title: row.type, detail: describePeriod(row), note: row.note,
            created_at: row.created_at, also_away: alsoAway(row),
            remaining: type.tracks_balance ? balance(people.find(row.employee_id), type, year).remaining : null,
          };
        });
    },

    /** Absences of a month. Colleagues see only that somebody is away. */
    calendar(actor, month) {
      if (!isMonth(month)) throw invalid('Please choose a month.');
      return service.absences(actor, monthStart(month), monthEnd(month));
    },
    absences(actor, from, to) {
      const staff = isStaff(actor);
      const team = new Set(staff ? [] : policy.teamOf(actor.employeeId));
      const department = db.value('SELECT department_id FROM employees WHERE id = ?', actor.employeeId);
      const rows = db.all(
        `${SELECT.replace('SELECT r.*', 'SELECT e.department_id, (SELECT name FROM departments WHERE id = e.department_id) AS department, r.*')} WHERE r.status IN ('approved','pending') AND r.end_date >= ? AND r.start_date <= ?
           AND (e.last_day IS NULL OR e.last_day >= ?) ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE, r.start_date`, from, to, from,
      );
      const entries = [];
      for (const row of rows) {
        const open = staff || team.has(row.employee_id) || row.employee_id === actor.employeeId;
        if (!open && (row.status !== 'approved' || department === null || row.department_id !== department)) continue;
        entries.push({
          employee_id: row.employee_id, person: row.person, department: row.department, start_date: row.start_date, end_date: row.end_date,
          start_part: row.start_part, end_part: row.end_part, type: open ? row.type : null, status: row.status,
        });
      }
      return { entries, holidays: db.all('SELECT date, name FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date', from, to) };
    },

    holidays(year) {
      const wanted = /^\d{4}$/.test(String(year)) ? String(year) : policy.today().slice(0, 4);
      return db.all("SELECT * FROM holidays WHERE date LIKE ? || '-%' ORDER BY date", wanted);
    },
    nextHolidays: (limit = 6) => db.all('SELECT * FROM holidays WHERE date >= ? ORDER BY date LIMIT ?', policy.today(), limit),
    addHolidays(actor, input) {
      policy.requireStaff(actor);
      const { holidays } = parse({ holidays: v.list(v.object({ date: v.date(), name: v.text(80) }), 200) }, input);
      if (!holidays.length) throw invalidField('holidays', 'Please enter at least one holiday.');
      return db.tx(() => {
        for (const row of holidays) {
          if (isHoliday(row.date)) throw conflict(`${formatDate(row.date)} is already a holiday.`);
          const id = db.insert('holidays', row);
          audit(actor, 'create', 'holiday', id, { changes: { [row.date]: [null, row.name] } });
        }
        service.recalculateAround(actor, holidays.map((row) => row.date));
        return holidays.length;
      });
    },
    removeHoliday(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM holidays WHERE id = ?', id);
        if (!row) throw notFound('This holiday');
        db.run('DELETE FROM holidays WHERE id = ?', id);
        audit(actor, 'delete', 'holiday', id, { changes: { [row.date]: [row.name, null] } });
        service.recalculateAround(actor, [row.date]);
      });
    },
    recalculateAround(actor, dates) {
      const ids = new Set();
      for (const date of dates.filter(isDate)) {
        for (const row of db.all("SELECT id FROM leave_requests WHERE status IN ('pending','approved') AND start_date <= ? AND end_date >= ?", date, date)) ids.add(row.id);
      }
      recalculate(actor, [...ids].map(find));
    },

    /** Approved half days per date, for timesheets and payroll. */
    approvedDays(employeeId, from, to) {
      const rows = db.all(
        `SELECT r.*, t.name AS type, t.paid FROM leave_requests r JOIN leave_types t ON t.id = r.type_id
         WHERE r.employee_id = ? AND r.status = 'approved' AND r.end_date >= ? AND r.start_date <= ? ORDER BY r.start_slot`, employeeId, from, to,
      );
      return rows.map((row) => ({ ...row, paid: Boolean(row.paid) }));
    },
    pendingCount: (employeeId, from, to) => db.value(
      "SELECT count(*) FROM leave_requests WHERE employee_id = ? AND status = 'pending' AND end_date >= ? AND start_date <= ?", employeeId, from, to,
    ),
  };

  approvals.register('L', { pending: service.pending, decide: service.decide });
  hooks.companyCreated.push((actor) => {
    settings.set({ leave_first_year: currentYear() });
    // Starting values that HR adapts to the law and the contracts.
    service.createType(actor, { name: 'Annual leave', paid: true, tracks_balance: true, entitlement: 40, carry_max: 10 });
    service.createType(actor, { name: 'Sick leave', paid: true, tracks_balance: false });
    service.createType(actor, { name: 'Unpaid leave', paid: false, tracks_balance: false });
  });
  hooks.settingsChanged.push((actor, before, after) => {
    if (before.leave_year_start !== after.leave_year_start) settings.set({ leave_first_year: currentYear() }); // nothing has been booked yet
    if (before.working_days.join() === after.working_days.join()) return;
    recalculate(actor, db.all("SELECT id FROM leave_requests WHERE status IN ('pending','approved') AND end_date >= ?", policy.today()).map((row) => find(row.id)));
  });
  // Leave after the last working day is not needed any more; leave before a later first day neither.
  hooks.employeeChanged.push((actor, before, after) => {
    if (before.last_day === after.last_day && before.hire_date === after.hire_date) return;
    const last = after.last_day ?? '9999-12-31';
    for (const row of db.all("SELECT * FROM leave_requests WHERE employee_id = ? AND status IN ('pending','approved') AND (end_date > ? OR start_date < ?)", after.id, last, after.hire_date)) {
      const cancelled = () => notifications.send([after.id], { kind: 'leave', link: '/leave', exceptId: actor.employeeId, text: text('notice.leave.outside', { period: formatRange(row.start_date, row.end_date) }) });
      if (row.start_date > last || row.end_date < after.hire_date) {
        cancelled();
        db.update('leave_requests', row.id, { status: 'cancelled', cancelled_at: clock.now() });
        audit(actor, 'cancel', 'leave', row.id, { employeeId: after.id, changes: { status: [row.status, 'cancelled'] } });
        continue;
      }
      const shorter = { ...row };
      if (row.end_date > last) Object.assign(shorter, { end_date: last, end_part: 'full' });
      if (row.start_date < after.hire_date) Object.assign(shorter, { start_date: after.hire_date, start_part: 'full' });
      if (shorter.start_date === shorter.end_date) shorter.start_part = shorter.end_part = shorter.start_part === 'full' ? shorter.end_part : shorter.start_part;
      const { total, years } = count(shorter);
      if (total) {
        const { start_date, start_part, end_date, end_part } = shorter;
        const { start, end } = slots(shorter);
        db.update('leave_requests', row.id, { start_date, start_part, end_date, end_part, start_slot: start, end_slot: end, half_days: total });
        saveYears(row.id, years);
        notifications.send([after.id], { kind: 'leave', link: '/leave', exceptId: actor.employeeId, text: text('notice.leave.shortened', { period: describePeriod({ ...shorter, half_days: total }) }) });
      } else {
        db.update('leave_requests', row.id, { status: 'cancelled', cancelled_at: clock.now() });
        cancelled();
      }
      audit(actor, 'recalculated', 'leave', row.id, { employeeId: after.id, changes: { period: [formatRange(row.start_date, row.end_date), formatRange(shorter.start_date, shorter.end_date)] } });
    }
  });
  return service;
}
