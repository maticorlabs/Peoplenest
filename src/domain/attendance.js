import {
  eachDay, formatDate, isMonth, localDate, localTime, monthEnd, monthStart, weekday, zonedSpan,
} from '../core/dates.js';
import { conflict, forbidden, invalid, invalidField, notFound } from '../core/errors.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';
import { halvesOn } from './leave-rules.js';

export const LONGEST_MS = 16 * 3_600_000;
const minutesBetween = (from, to) => Math.floor((to - from) / 60_000);

export function createAttendance({ db, clock, settings, policy, people, leave, notifications, audit, hooks, locks, approvals }) {
  const zone = () => settings.get('timezone');
  const time = (ms) => localTime(ms, zone());
  const describe = (row) => `${formatDate(row.work_date)}, ${time(row.check_in)} to ${time(row.check_out)}`;

  function employed(person, date) {
    if (date < person.hire_date) throw conflict(`Your employment begins on ${formatDate(person.hire_date)}.`);
    if (person.last_day && date > person.last_day) throw conflict('The employment has ended.');
  }

  /** The running entry, unless it is so old that the check-out was obviously forgotten. */
  function running(employeeId) {
    const row = db.get('SELECT * FROM attendance WHERE employee_id = ? AND check_out IS NULL AND forgotten = 0', employeeId);
    if (!row) return { row: null, forgotten: null };
    return clock.now() - row.check_in <= LONGEST_MS ? { row, forgotten: null } : { row: null, forgotten: row };
  }
  const markForgotten = (row) => db.update('attendance', row.id, { forgotten: 1 });

  function overlapping(employeeId, from, to, exceptId) {
    return db.get(
      `SELECT * FROM attendance WHERE employee_id = ? AND id <> ? AND forgotten = 0 AND check_in < ? AND coalesce(check_out, ?) > ? LIMIT 1`,
      employeeId, exceptId ?? 0, to, clock.now(), from,
    );
  }

  const SELECT = `
    SELECT c.*, e.first_name || ' ' || e.last_name AS person, d.first_name || ' ' || d.last_name AS decided_by_name
    FROM attendance_corrections c JOIN employees e ON e.id = c.employee_id LEFT JOIN employees d ON d.id = c.decided_by`;

  function requireFree(row) {
    const other = overlapping(row.employee_id, row.check_in, row.check_out, row.attendance_id);
    if (other) {
      throw conflict(`There is already an entry on ${formatDate(other.work_date)} from ${time(other.check_in)}${other.check_out ? ` to ${time(other.check_out)}` : ''}. Please correct that entry.`, 'overlap');
    }
  }

  function book(row) {
    const values = { work_date: row.work_date, check_in: row.check_in, check_out: row.check_out, forgotten: 0, source: 'correction' };
    if (row.attendance_id) db.update('attendance', row.attendance_id, values);
    else db.insert('attendance', { ...values, employee_id: row.employee_id });
  }

  const service = {
    status(actor) {
      const { row, forgotten } = running(actor.employeeId);
      const today = policy.today();
      const done = db.all('SELECT check_in, check_out FROM attendance WHERE employee_id = ? AND work_date = ? AND check_out IS NOT NULL', actor.employeeId, today)
        .reduce((sum, entry) => sum + minutesBetween(entry.check_in, entry.check_out), 0);
      return {
        since: row ? row.check_in : null, since_text: row ? time(row.check_in) : null,
        minutes_today: done + (row && row.work_date === today ? minutesBetween(row.check_in, clock.now()) : 0),
        forgotten: forgotten ? forgotten.work_date : null,
      };
    },

    checkIn(actor) {
      return db.tx(() => {
        const person = people.find(actor.employeeId);
        const now = clock.now();
        const today = policy.today();
        employed(person, today);
        const { row, forgotten } = running(person.id);
        if (row) return { booked: false, since: time(row.check_in), date: row.work_date };
        if (forgotten) markForgotten(forgotten);
        locks.require(person.id, today);
        const last = db.value('SELECT max(check_out) FROM attendance WHERE employee_id = ?', person.id);
        db.insert('attendance', { employee_id: person.id, work_date: today, check_in: Math.max(now, last ?? 0), source: actor.channel });
        return { booked: true, at: time(now), forgotten: forgotten ? forgotten.work_date : null };
      });
    },

    checkOut(actor) {
      return db.tx(() => {
        const { row, forgotten } = running(actor.employeeId);
        if (forgotten) markForgotten(forgotten);
        if (!row) return { booked: false, forgotten: forgotten ? forgotten.work_date : null };
        locks.require(actor.employeeId, row.work_date);
        const end = Math.max(clock.now(), row.check_in + 1);
        db.update('attendance', row.id, { check_out: end });
        const total = db.all('SELECT check_in, check_out FROM attendance WHERE employee_id = ? AND work_date = ? AND check_out IS NOT NULL', actor.employeeId, row.work_date)
          .reduce((sum, entry) => sum + minutesBetween(entry.check_in, entry.check_out), 0);
        return { booked: true, at: time(end), minutes: minutesBetween(row.check_in, end), total, date: row.work_date };
      });
    },

    /** HR may correct others directly; everybody else asks. */
    correct(actor, input) {
      const data = parse({
        employee_id: v.id({ optional: true }), attendance_id: v.id({ optional: true }), work_date: v.date(),
        check_in: v.time(), check_out: v.time(), reason: v.text(300),
      }, input);
      const employeeId = data.employee_id ?? actor.employeeId;
      const direct = employeeId !== actor.employeeId;
      if (direct) policy.requireStaff(actor);
      policy.requireLevel(actor, employeeId, 'full', 'self');
      if (data.check_in === data.check_out) throw invalidField('check_out', 'The times must be different.');
      return db.tx(() => {
        const person = people.find(employeeId);
        employed(person, data.work_date);
        const [from, to] = zonedSpan(data.work_date, data.check_in, data.check_out, zone());
        if (to > clock.now()) throw invalidField('check_out', 'Times in the future cannot be entered.');
        if (to - from > LONGEST_MS) throw invalidField('check_out', 'At most 16 hours are possible. Please check the times.');
        locks.require(employeeId, data.work_date);
        if (data.attendance_id) {
          const entry = db.get('SELECT * FROM attendance WHERE id = ? AND employee_id = ?', data.attendance_id, employeeId);
          if (!entry) throw notFound('This entry');
          locks.require(employeeId, entry.work_date);
          if (db.value("SELECT 1 FROM attendance_corrections WHERE attendance_id = ? AND status = 'pending'", entry.id)) {
            throw conflict('A correction of this entry is already waiting for a decision.');
          }
        }
        const row = { employee_id: employeeId, attendance_id: data.attendance_id, work_date: data.work_date, check_in: from, check_out: to };
        requireFree(row);
        const now = clock.now();
        const id = db.insert('attendance_corrections', {
          ...row, reason: data.reason, status: direct ? 'approved' : 'pending', created_at: now,
          ...(direct ? { decided_by: actor.employeeId, decided_at: now } : {}),
        });
        if (direct) book(row);
        audit(actor, direct ? 'entered' : 'request', 'time_correction', id, { employeeId, changes: { period: [null, describe(row)], reason: [null, data.reason] } });
        const values = { ref: `A${id}`, person: `${person.first_name} ${person.last_name}`, period: describe(row), reason: data.reason, note: ' Entered by HR.' };
        if (direct) notifications.send([employeeId], { kind: 'time', link: '/time', text: text('notice.time.approved', values) });
        else {
          notifications.send(policy.askedPeople(employeeId), {
            kind: 'request', link: '/', exceptId: employeeId, text: text('notice.time.request', values), hint: text('notice.decide_hint', { ref: `A${id}` }),
          });
        }
        return id;
      });
    },

    decide(actor, id, input) {
      const { approve, note } = parse({ approve: v.bool(), note: v.text(500, { optional: true, lines: true }) }, input);
      return db.tx(() => {
        const row = db.get(`${SELECT} WHERE c.id = ?`, id);
        if (!row || policy.level(actor, row.employee_id) === 'none') throw notFound('This request');
        if (!policy.canDecide(actor, row.employee_id)) throw forbidden('You cannot decide on your own request.');
        if (row.status !== 'pending') throw conflict(`This request has already been ${row.status}${row.decided_by_name ? ` by ${row.decided_by_name}` : ''}.`, 'decided');
        if (!approve && !note) throw invalidField('note', 'Please give a reason.');
        if (approve) {
          locks.require(row.employee_id, row.work_date);
          // The entry that is corrected may lie in another month.
          const original = row.attendance_id && db.value('SELECT work_date FROM attendance WHERE id = ?', row.attendance_id);
          if (original) locks.require(row.employee_id, original);
          requireFree(row);
          book(row);
        }
        db.update('attendance_corrections', id, { status: approve ? 'approved' : 'rejected', decided_by: actor.employeeId, decided_at: clock.now(), decision_note: note });
        const own = row.employee_id === actor.employeeId;
        audit(actor, own ? 'self-approved' : approve ? 'approve' : 'reject', 'time_correction', id, { employeeId: row.employee_id, changes: { status: ['pending', approve ? 'approved' : 'rejected'] } });
        notifications.send([row.employee_id], {
          kind: 'decision', link: '/time', exceptId: own ? actor.employeeId : null,
          text: text(approve ? 'notice.time.approved' : 'notice.time.rejected', { period: describe(row), note: note ? ` Note: ${note}` : '' }),
        });
        return { person: row.person, type: 'Time correction', period: describe(row), status: approve ? 'approved' : 'rejected' };
      });
    },
    cancelCorrection(actor, id) {
      db.tx(() => {
        const { changes } = db.run("UPDATE attendance_corrections SET status = 'cancelled' WHERE id = ? AND employee_id = ? AND status = 'pending'", id, actor.employeeId);
        if (!changes) throw notFound('This open request');
        audit(actor, 'cancel', 'time_correction', id, { employeeId: actor.employeeId });
      });
    },
    /** Removes an entry that is wrong as a whole. */
    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM attendance WHERE id = ?', id);
        if (!row) throw notFound('This entry');
        if (!policy.canDecide(actor, row.employee_id)) throw forbidden('You cannot delete your own times.');
        locks.require(row.employee_id, row.work_date);
        db.run('DELETE FROM attendance WHERE id = ?', id);
        audit(actor, 'delete', 'attendance', id, {
          employeeId: row.employee_id, changes: { period: [`${formatDate(row.work_date)}, ${time(row.check_in)} to ${row.check_out ? time(row.check_out) : 'open'}`, null] },
        });
      });
    },

    pending(actor) {
      const team = policy.decidesFor(actor);
      return db.all(`${SELECT} WHERE c.status = 'pending' ORDER BY c.work_date, c.id`)
        .filter((row) => (team === null || team.includes(row.employee_id)) && policy.canDecide(actor, row.employee_id))
        .map((row) => ({
          id: row.id, kind: 'time', employee_id: row.employee_id, person: row.person, title: row.attendance_id ? 'Corrected time' : 'Missing time',
          detail: describe(row), note: row.reason, created_at: row.created_at,
        }));
    },

    /** Planned and worked time of every day of a month. */
    month(actor, employeeId, month) {
      policy.requireLevel(actor, employeeId, 'full', 'team', 'self');
      if (!isMonth(month)) throw invalid('Please choose a month.');
      return {
        ...service.timesheet(people.find(employeeId), month),
        locked: Boolean(locks.lockedMonth(employeeId, monthStart(month))),
        corrections: db.all(`${SELECT} WHERE c.employee_id = ? AND c.work_date BETWEEN ? AND ? ORDER BY c.id DESC`, employeeId, monthStart(month), monthEnd(month))
          .map((row) => ({ id: row.id, ref: `A${row.id}`, period: describe(row), reason: row.reason, status: row.status, decision_note: row.decision_note })),
      };
    },
    timesheet(person, month) {
      const from = monthStart(month);
      const to = monthEnd(month);
      const today = localDate(clock.now(), zone());
      const workingDays = settings.get('working_days');
      const agreed = db.all('SELECT valid_from, weekly_minutes FROM work_times WHERE employee_id = ? ORDER BY valid_from DESC', person.id);
      const dailyOn = (date) => Math.round((agreed.find((row) => row.valid_from <= date)?.weekly_minutes ?? person.weekly_minutes) / workingDays.length);
      const holidays = new Map(db.all('SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?', from, to).map((row) => [row.date, row.name]));
      const absences = leave.approvedDays(person.id, from, to);
      const entries = db.all('SELECT * FROM attendance WHERE employee_id = ? AND work_date BETWEEN ? AND ? ORDER BY check_in', person.id, from, to);
      // Nobody could check in before Peoplenest was introduced; own entries from an earlier time count.
      const earliest = db.value('SELECT min(work_date) FROM attendance WHERE employee_id = ?', person.id);
      const introduced = settings.get('time_first_day');
      const begin = earliest && earliest < introduced ? earliest : introduced;
      const totals = { planned: 0, worked: 0, planned_until_today: 0, missing: 0, open: 0 };
      const days = eachDay(from, to).map((date) => {
        const daily = dailyOn(date);
        const employedThen = date >= person.hire_date && (!person.last_day || date <= person.last_day);
        const workday = employedThen && workingDays.includes(weekday(date));
        const holiday = holidays.get(date) ?? null;
        const leaves = workday && !holiday
          ? absences.map((row) => ({ type: row.type, paid: row.paid, half_days: halvesOn(date, row.start_slot, row.end_slot) })).filter((row) => row.half_days) : [];
        const absent = Math.min(2, leaves.reduce((sum, row) => sum + row.half_days, 0));
        const planned = workday && !holiday ? Math.round((daily * (2 - absent)) / 2) : 0;
        const list = entries.filter((entry) => entry.work_date === date).map((entry) => ({
          id: entry.id, from: time(entry.check_in), to: entry.check_out ? time(entry.check_out) : null,
          minutes: entry.check_out ? minutesBetween(entry.check_in, entry.check_out) : 0,
          state: entry.check_out ? 'done' : entry.forgotten || clock.now() - entry.check_in > LONGEST_MS ? 'forgotten' : 'running',
        }));
        const worked = list.reduce((sum, entry) => sum + entry.minutes, 0);
        const open = list.some((entry) => entry.state !== 'done');
        const missing = planned > 0 && worked === 0 && date < today && date >= begin;
        totals.planned += planned;
        totals.worked += worked;
        if ((date < today && date >= begin) || (date === today && worked)) totals.planned_until_today += planned;
        totals.missing += Number(missing);
        totals.open += Number(open);
        return { date, daily_minutes: daily, employed: employedThen, workday, holiday, planned, worked, entries: list, leave: leaves, missing, open };
      });
      return { month, daily_minutes: dailyOn(to), days, totals: { ...totals, balance: totals.worked - totals.planned_until_today } };
    },

    /** Who is at work now; for managers and HR. */
    today(actor) {
      const team = policy.decidesFor(actor);
      const today = policy.today();
      return people.all().filter((row) => row.state === 'active' && row.id !== actor.employeeId && (team === null || team.includes(row.id))).map((row) => {
        const { row: entry } = running(row.id);
        const last = db.value('SELECT max(check_out) FROM attendance WHERE employee_id = ? AND work_date = ?', row.id, today);
        return { employee_id: row.id, person: `${row.first_name} ${row.last_name}`, department: row.department, since: entry ? time(entry.check_in) : null, until: !entry && last ? time(last) : null };
      });
    },
  };
  hooks.companyCreated.push(() => settings.set({ time_first_day: policy.today() }));
  hooks.employeeCreated.push((_actor, person) => {
    db.insert('work_times', { employee_id: person.id, valid_from: '1900-01-01', weekly_minutes: person.weekly_minutes });
  });
  hooks.employeeChanged.push((_actor, before, after, { weeklyFrom }) => {
    if (before.weekly_minutes === after.weekly_minutes) return;
    const from = weeklyFrom ?? policy.today();
    if (from > policy.today()) throw invalidField('weekly_from', 'Please enter the change on the day from which it applies, not earlier.');
    locks.require(after.id, from, '9999-12-31');
    db.run('INSERT OR IGNORE INTO work_times (employee_id, valid_from, weekly_minutes) VALUES (?, ?, ?)', after.id, '1900-01-01', before.weekly_minutes);
    db.run('DELETE FROM work_times WHERE employee_id = ? AND valid_from >= ?', after.id, from);
    db.insert('work_times', { employee_id: after.id, valid_from: from, weekly_minutes: after.weekly_minutes });
  });
  approvals.register('A', { pending: service.pending, decide: service.decide });
  return service;
}
