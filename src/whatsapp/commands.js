import { formatDate, formatMinutes, formatMonth, formatHalfDays, daysLabel, weekdayName } from '../core/dates.js';
import { AppError } from '../core/errors.js';
import { formatAmount, parseMoney } from '../core/money.js';
import { CATEGORIES } from '../domain/expenses.js';
import { isCancel, isNo, isYes, readDate, readNumber, readPeriod } from './read-text.js';
import { text } from './texts/index.js';

const shorten = (value, max) => (value.length > max ? `${value.slice(0, max - 3)}...` : value);
const numbered = (lines) => lines.map((line, index) => `${index + 1} ${line}`).join('\n');
const PARTS = ['full', 'am', 'pm'];
const CATEGORY_KEYS = Object.keys(CATEGORIES);

/**
 * The commands and their dialogues. `ctx` offers actor, today, body, file and
 *   next(dialog, step, data)  remembers where the dialogue continues
 * Every function returns the text of the one reply. A thrown AppError undoes everything
 * and leaves the dialogue where it was.
 */
export function createCommands({ settings, policy, leave, attendance, payroll, payslipLinks, expenses, tasks, tickets, announcements, approvals, links, localAddress }) {
  const list = (key, lines, values = {}) => text(key, { ...values, list: lines.join('\n') });

  // --- Menu -------------------------------------------------------------------------------------
  function menu(ctx) {
    const items = ['balance', 'apply leave', 'my leave', 'check in', 'check out', 'payslip', 'holidays', 'my tasks', 'expense', 'ask hr', 'news'];
    const team = policy.decidesFor(ctx.actor);
    if (team === null || team.length) items.push('approvals');
    ctx.next('menu', 'choose', { items });
    return text('menu', { name: ctx.actor.name, list: numbered(items.map((name) => text(`menu.${name}`))) });
  }

  // --- Leave ------------------------------------------------------------------------------------
  function balance({ actor }) {
    const rows = leave.balances(actor, actor.employeeId);
    if (!rows.length) return text('balance.none');
    return list('balance', rows.map((row) => text('balance.line', {
      type: row.type, year: row.year, remaining: daysLabel(row.remaining), entitled: formatHalfDays(row.entitled + row.carried + row.adjusted),
      approved: formatHalfDays(row.approved), pending: formatHalfDays(row.pending),
    })));
  }
  function leaveTypes(actor) {
    const left = new Map(leave.balances(actor, actor.employeeId).map((row) => [row.type_id, row.remaining]));
    return leave.types({ ...actor, role: 'employee' }).map((type) => ({ ...type, left: left.get(type.id) }));
  }
  /** Asks for the first missing detail, then shows the calculated request. */
  function continueLeave(ctx, data) {
    const types = leaveTypes(ctx.actor);
    if (!types.length) throw new AppError(409, 'conflict', text('leave.no_types'));
    if (types.length === 1) data.type_id ??= types[0].id;
    if (!data.type_id) {
      ctx.next('leave', 'type', { ...data, types: types.map((type) => type.id) });
      return list('leave.type', [numbered(types.map((type) => (type.left === undefined ? type.name : text('leave.type_left', { type: type.name, left: daysLabel(type.left) }))))]);
    }
    if (!data.start_date) {
      ctx.next('leave', 'start', data);
      return text('leave.start');
    }
    if (!data.end_date) {
      ctx.next('leave', 'end', data);
      return text('leave.end', { start: `${weekdayName(data.start_date)} ${formatDate(data.start_date)}` });
    }
    if (data.start_date === data.end_date && !data.part) {
      ctx.next('leave', 'part', data);
      return text('leave.part', { date: `${weekdayName(data.start_date)} ${formatDate(data.start_date)}` });
    }
    const part = data.start_date === data.end_date ? data.part : 'full';
    const request = { type_id: data.type_id, start_date: data.start_date, end_date: data.end_date, start_part: part, end_part: part };
    const result = leave.preview(ctx.actor, request);
    const after = result.balance_after.map((row) => text('leave.after', { year: row.year, left: daysLabel(row.remaining) }));
    if (result.balance_after.some((row) => row.remaining < 0)) throw new AppError(409, 'balance', text('leave.too_much', { days: daysLabel(result.half_days), type: result.type }));
    ctx.next('leave', 'confirm', { request });
    return text('leave.confirm', { type: result.type, period: result.period, after: after.join('') });
  }
  function applyLeave(ctx, [words]) {
    const data = {};
    let rest = words ?? '';
    for (const type of leaveTypes(ctx.actor)) {
      const at = rest.toLowerCase().indexOf(type.name.toLowerCase());
      if (at < 0) continue;
      data.type_id = type.id;
      rest = (rest.slice(0, at) + rest.slice(at + type.name.length)).trim();
    }
    const period = rest ? readPeriod(rest, ctx.today) : null;
    if (period) [data.start_date, data.end_date] = period;
    return continueLeave(ctx, data);
  }
  function myLeave({ actor, today }) {
    const rows = leave.list(actor, actor.employeeId).filter((row) => row.end_date >= today && ['pending', 'approved'].includes(row.status)).reverse().slice(0, 10);
    if (!rows.length) return text('my_leave.none');
    return list('my_leave', rows.map((row) => text('my_leave.line', { ref: row.ref, type: row.type, period: row.period, status: text(`status.${row.status}`) })));
  }
  function cancelLeave(ctx, [id]) {
    const row = leave.list(ctx.actor, ctx.actor.employeeId).find((entry) => entry.id === Number(id) && ['pending', 'approved'].includes(entry.status));
    if (!row) return text('not_found');
    ctx.next('cancel leave', 'confirm', { id: row.id });
    return text('leave.cancel_confirm', { type: row.type, period: row.period });
  }
  function holidays() {
    const rows = leave.nextHolidays();
    return rows.length ? list('holidays', rows.map((row) => `${weekdayName(row.date)} ${formatDate(row.date)}: ${row.name}`)) : text('holidays.none');
  }

  // --- Time -------------------------------------------------------------------------------------
  function checkIn({ actor }) {
    const result = attendance.checkIn(actor);
    if (!result.booked) return text('check_in.already', { since: result.since });
    return text('check_in', { at: result.at }) + (result.forgotten ? text('check_in.forgotten', { date: formatDate(result.forgotten) }) : '');
  }
  function checkOut({ actor }) {
    const result = attendance.checkOut(actor);
    if (result.booked) return text('check_out', { at: result.at, time: formatMinutes(result.minutes), total: formatMinutes(result.total) });
    return result.forgotten ? text('check_out.forgotten', { date: formatDate(result.forgotten) }) : text('check_out.none');
  }

  // --- Payslip ----------------------------------------------------------------------------------
  function payslip(ctx) {
    const rows = payroll.ownSlips(ctx.actor.employeeId).slice(0, 6);
    if (!rows.length) return text('payslip.none');
    ctx.next('payslip', 'choose', { ids: rows.map((row) => row.id) });
    return text('payslip.choose', { list: numbered(rows.map((row) => formatMonth(row.month))) });
  }

  // --- Expenses ---------------------------------------------------------------------------------
  const money = (amount) => `${settings.get('currency')} ${formatAmount(amount, settings.get('currency'))}`;
  const readAmount = (value) => {
    const amount = parseMoney(value.replace(/[^\d.,]/g, ''), settings.get('currency'));
    return amount && amount <= 1_000_000_000_000 ? amount : null;
  };
  function continueExpense(ctx, data) {
    if (!data.amount) {
      ctx.next('expense', 'amount', data);
      return text(data.file ? 'expense.amount_photo' : 'expense.amount', { currency: settings.get('currency') });
    }
    if (!data.category) {
      ctx.next('expense', 'category', data);
      return text('expense.category', { list: numbered(Object.values(CATEGORIES)) });
    }
    if (!data.description) {
      ctx.next('expense', 'description', data);
      return text('expense.description');
    }
    if (!data.spent_on) {
      ctx.next('expense', 'date', data);
      return text('expense.date');
    }
    if (data.file === undefined) {
      ctx.next('expense', 'receipt', data);
      return text('expense.receipt');
    }
    ctx.next('expense', 'confirm', data);
    return text('expense.confirm', {
      amount: money(data.amount), category: CATEGORIES[data.category], description: data.description, date: formatDate(data.spent_on), receipt: text(data.file ? 'expense.with' : 'expense.without'),
    });
  }
  /** "expense 45.90 taxi to the airport" */
  function expense(ctx, [words]) {
    const data = {};
    const match = /^(?:[A-Z]{3} |\p{Sc} ?)?(\d[\d.,]*)(?: ?\p{Sc}| [A-Z]{3}(?= |$))?(?: (?:for )?([^]+))?$/u.exec(words ?? '');
    if (match) {
      data.amount = readAmount(match[1]);
      if (match[2]) data.description = shorten(match[2].replace(/\s+/g, ' ').trim(), 200);
    }
    return continueExpense(ctx, data);
  }
  function myExpenses({ actor }) {
    const rows = expenses.mine(actor).slice(0, 6);
    if (!rows.length) return text('my_expenses.none');
    return list('my_expenses', rows.map((row) => text('my_expenses.line', { ref: row.ref, amount: money(row.amount), description: shorten(row.description, 60), status: text(`status.${row.status}`) })));
  }

  // --- Tasks, questions, news ------------------------------------------------------------------
  function myTasks({ actor }) {
    const rows = tasks.mine(actor);
    if (!rows.length) return text('tasks.none');
    const lines = rows.slice(0, 10).map((row) => text('tasks.line', { id: row.id, title: row.title, date: formatDate(row.due_date) }));
    return list('tasks', lines, { id: rows[0].id, more: rows.length > 10 ? text('more', { count: rows.length - 10 }) : '' });
  }
  const done = ({ actor }, [id]) => text('tasks.done', { title: tasks.setDone(actor, Number(id), true).title });
  function send(ctx, body) {
    const [first] = body.split('\n');
    const id = tickets.ask(ctx.actor, { subject: shorten(first.trim() || body, 100), body });
    return text('ask.sent', { id });
  }
  function askHr(ctx, [body]) {
    if (body) return send(ctx, shorten(body, 3000));
    ctx.next('ask', 'text', {});
    return text('ask.text');
  }
  function answerQuestion(ctx, [id, body]) {
    if (!body) {
      ctx.next('question', 'text', { id: Number(id) });
      return text('question.text', { subject: tickets.read(ctx.actor, Number(id)).subject });
    }
    tickets.reply(ctx.actor, Number(id), { body: shorten(body, 3000) });
    return text('question.sent', { id });
  }
  function myQuestions({ actor }) {
    const rows = tickets.mine(actor).slice(0, 6);
    if (!rows.length) return text('questions.none');
    return list('questions', rows.map((row) => text('questions.line', { id: row.id, subject: shorten(row.subject, 60), status: text(`status.${row.status}`) })));
  }
  function news({ actor }) {
    const rows = announcements.list(actor, { limit: 3 });
    if (!rows.length) return text('news.none');
    for (const row of rows) announcements.markSeen(actor, row.id);
    return rows.map((row) => `*${row.title}*\n${shorten(row.body, 1100)}`).join('\n\n');
  }

  // --- Decisions --------------------------------------------------------------------------------
  const describe = (entry) => text('approvals.line', { ref: entry.ref, person: entry.person, title: entry.title, detail: entry.detail });
  function openApprovals({ actor }) {
    const rows = approvals.pending(actor);
    if (!rows.length) return text('approvals.none');
    return list('approvals', rows.slice(0, 8).map(describe), { ref: rows[0].ref, more: rows.length > 8 ? text('more', { count: rows.length - 8 }) : '' });
  }
  /** Finds the reference: complete, only the number, or nothing when a single request waits. */
  function reference(actor, letter, number) {
    if (letter && number) return { letter: letter.toUpperCase(), id: Number(number) };
    const rows = approvals.pending(actor).filter((entry) => !number || entry.id === Number(number));
    if (rows.length === 1) return { letter: rows[0].ref[0], id: rows[0].id };
    if (!rows.length) return { reply: text(number ? 'not_found' : 'approvals.none') };
    return { reply: list('approvals.which', rows.slice(0, 8).map(describe), { ref: rows[0].ref }) };
  }
  function approve({ actor }, [letter, number]) {
    const { letter: area, id, reply } = reference(actor, letter, number);
    if (reply) return reply;
    const result = approvals.decide(actor, area, id, { approve: true });
    return text('approve.done', { person: result.person, type: result.type, period: result.period });
  }
  function reject(ctx, [letter, number, reason]) {
    const { letter: area, id, reply } = reference(ctx.actor, letter, number);
    if (reply) return reply;
    if (!reason) {
      const entry = approvals.pending(ctx.actor).find((row) => row.ref === `${area}${id}`);
      if (!entry) return text('not_found');
      ctx.next('reject', 'reason', { ref: entry.ref });
      return text('reject.reason', { person: entry.person, title: entry.title, detail: entry.detail });
    }
    const result = approvals.decide(ctx.actor, area, id, { approve: false, note: shorten(reason, 500) });
    return text('reject.done', { person: result.person, type: result.type, period: result.period });
  }

  function unlink(ctx) {
    if (ctx.actor.channel !== 'whatsapp') return text('unlink.simulator');
    ctx.next('unlink', 'confirm', {});
    return text('unlink.confirm');
  }

  const run = {
    help: menu, balance, 'apply leave': applyLeave, 'my leave': myLeave, 'cancel leave': cancelLeave, 'check in': checkIn, 'check out': checkOut,
    payslip, holidays, 'my tasks': myTasks, done, expense, 'my expenses': myExpenses, 'ask hr': askHr, question: answerQuestion, 'my questions': myQuestions,
    news, approvals: openApprovals, approve, reject, unlink,
  };

  /** Yes and no questions work the same everywhere. */
  const confirm = (action) => (ctx, data) => {
    if (isYes(ctx.body)) return action(ctx, data);
    if (isNo(ctx.body)) return text('cancelled');
    throw new AppError(400, 'invalid', text('yes_or_no'));
  };
  const choose = (ctx, choices) => {
    const number = readNumber(ctx.body);
    if (!number || number > choices.length) throw new AppError(400, 'invalid', text('choose_number', { max: choices.length }));
    return choices[number - 1];
  };
  const words = (ctx, max) => {
    const value = ctx.body.trim();
    if (!value) throw new AppError(400, 'invalid', text('text_needed'));
    return shorten(value, max);
  };
  const date = (ctx, near = ctx.today) => {
    const value = readDate(ctx.body, near);
    if (!value) throw new AppError(400, 'invalid', text('date_unclear'));
    return value;
  };

  /** Steps with `free` take any text; at all others another command ends the dialogue. */
  const free = (step) => Object.assign(step, { free: true });
  const dialogs = {
    menu: { choose: (ctx, { items }) => run[choose(ctx, items)](ctx, []) },
    leave: {
      type: (ctx, { types, ...data }) => continueLeave(ctx, { ...data, type_id: choose(ctx, types) }),
      start: (ctx, data) => {
        const period = readPeriod(ctx.body, ctx.today);
        if (!period) throw new AppError(400, 'invalid', text('date_unclear'));
        const several = period[0] !== period[1];
        return continueLeave(ctx, { ...data, start_date: period[0], ...(several ? { end_date: period[1] } : {}) });
      },
      end: (ctx, data) => {
        const end = /^(same|same day|one day|1)$/i.test(ctx.body.trim()) ? data.start_date : date(ctx, data.start_date);
        if (end < data.start_date) throw new AppError(400, 'invalid', text('leave.end_before', { start: formatDate(data.start_date) }));
        return continueLeave(ctx, { ...data, end_date: end });
      },
      part: (ctx, data) => continueLeave(ctx, { ...data, part: choose(ctx, PARTS) }),
      confirm: confirm((ctx, { request }) => {
        const id = leave.request(ctx.actor, request);
        return text('leave.sent', { ref: `L${id}` });
      }),
    },
    'cancel leave': { confirm: confirm((ctx, { id }) => text('leave.cancelled', leave.cancel(ctx.actor, id))) },
    payslip: {
      choose: (ctx, { ids }) => {
        const { url, month } = payslipLinks.create(ctx.actor, ids.length === 1 && isYes(ctx.body) ? ids[0] : choose(ctx, ids), ctx.actor.channel === 'simulator' ? localAddress() : null);
        return text('payslip.link', { month: formatMonth(month), url });
      },
    },
    expense: {
      amount: (ctx, data) => {
        const amount = readAmount(ctx.body);
        if (!amount) throw new AppError(400, 'invalid', text('amount_unclear'));
        return continueExpense(ctx, { ...data, amount });
      },
      category: (ctx, data) => continueExpense(ctx, { ...data, category: choose(ctx, CATEGORY_KEYS) }),
      description: free((ctx, data) => continueExpense(ctx, { ...data, description: words(ctx, 200).replace(/\s+/g, ' ') })),
      date: (ctx, data) => continueExpense(ctx, { ...data, spent_on: date(ctx) }),
      receipt: (ctx, data) => {
        if (ctx.photo) return continueExpense(ctx, { ...data, file: ctx.photo });
        if (/^(skip|none|no|2)$/i.test(ctx.body.trim())) return continueExpense(ctx, { ...data, file: null });
        throw new AppError(400, 'invalid', text('expense.receipt'));
      },
      confirm: (ctx, data) => {
        if (ctx.photo) return continueExpense(ctx, { ...data, file: ctx.photo });
        if (/^skip$/i.test(ctx.body.trim())) return continueExpense(ctx, { ...data, file: null });
        return confirm(() => {
          const { file, ...values } = data;
          const id = expenses.create(ctx.actor, values);
          if (file) expenses.addReceipt(ctx.actor, id, { name: 'receipt', content: ctx.file });
          return text('expense.sent', { ref: `E${id}` });
        })(ctx, data);
      },
    },
    ask: {
      text: free((ctx) => {
        const body = words(ctx, 3000);
        ctx.next('ask', 'confirm', { body });
        return text('ask.confirm', { body: shorten(body, 600) });
      }),
      confirm: confirm((ctx, { body }) => send(ctx, body)),
    },
    question: { text: free((ctx, { id }) => answerQuestion(ctx, [id, words(ctx, 3000)])) },
    reject: { reason: free((ctx, { ref }) => reject(ctx, [ref[0], ref.slice(1), words(ctx, 500)])) },
    unlink: {
      confirm: confirm((ctx) => {
        links.unlinkOwn(ctx.actor);
        return null;
      }),
    },
    /** A change that Claude proposed. */
    proposal: { confirm: confirm((ctx, { name, args }) => run[name](ctx, args)) },
  };

  /** Turns the checked proposal of Claude into a command; every change is shown first. */
  function propose(ctx, proposal) {
    const { command } = proposal;
    if (command === 'apply leave') {
      const type = leaveTypes(ctx.actor).find((entry) => entry.name === proposal.leave_type);
      return continueLeave(ctx, { type_id: type?.id, start_date: proposal.start_date, end_date: proposal.end_date, part: proposal.day_part ?? undefined });
    }
    if (command === 'expense') {
      return continueExpense(ctx, { amount: proposal.amount ? readAmount(proposal.amount) : null, description: proposal.description ?? undefined });
    }
    if (command === 'ask hr') {
      ctx.next('ask', 'confirm', { body: shorten(ctx.body.trim(), 3000) });
      return text('ask.confirm', { body: shorten(ctx.body.trim(), 600) });
    }
    if (command === 'check in' || command === 'check out') {
      ctx.next('proposal', 'confirm', { name: command, args: [] });
      return text(`propose.${command}`);
    }
    if (command === 'approve' || command === 'reject') {
      const [, letter, number] = /^([LEA])?(\d+)?$/.exec(proposal.reference ?? '');
      const found = reference(ctx.actor, letter, number);
      if (found.reply) return found.reply;
      if (command === 'reject') return reject(ctx, [found.letter, found.id, null]);
      const entry = approvals.pending(ctx.actor).find((row) => row.ref === `${found.letter}${found.id}`);
      if (!entry) return text('not_found');
      ctx.next('proposal', 'confirm', { name: 'approve', args: [found.letter, found.id] });
      return text('propose.approve', { entry: describe(entry) });
    }
    return run[command](ctx, []);
  }

  return { run, dialogs, propose, menu, continueExpense, isCancel };
}
