import { AppError } from '../core/errors.js';
import { created } from './router.js';

const number = (value, fallback) => (value === undefined ? fallback : Number(value));

export function timeRoutes(router, app) {
  const { people, leave, attendance, approvals, policy, settings } = app;
  const person = (actor, query) => number(query.employee_id, actor.employeeId);

  router.get('/api/leave/types', ({ actor }) => ({ types: leave.types(actor) }));
  router.post('/api/leave/types', ({ actor, body }) => created(leave.createType(actor, body)));
  router.patch('/api/leave/types/:id', ({ actor, params, body }) => leave.changeType(actor, params.id, body));
  router.get('/api/leave/balances', ({ actor, query }) => ({
    year: number(query.year, leave.leaveYear()), current_year: leave.leaveYear(), first_year: settings.get('leave_first_year'),
    balances: leave.balances(actor, person(actor, query), number(query.year, undefined)),
    adjustments: leave.adjustments(actor, person(actor, query)), can_adjust: leave.mayAdjust(actor, person(actor, query)),
  }));
  router.post('/api/employees/:id/leave-adjustments', ({ actor, params, body }) => created(leave.adjust(actor, params.id, body)));

  router.get('/api/leave/requests', ({ actor, query }) => ({ requests: leave.list(actor, person(actor, query), number(query.year, null)) }));
  router.post('/api/leave/preview', ({ actor, body }) => leave.preview(actor, body));
  router.post('/api/leave/requests', ({ actor, body }) => created(leave.request(actor, body)));
  router.post('/api/leave/requests/:id/cancel', ({ actor, params }) => leave.cancel(actor, params.id));
  router.get('/api/leave/calendar', ({ actor, query }) => leave.calendar(actor, query.month ?? policy.today().slice(0, 7)));

  router.get('/api/holidays', ({ query }) => ({ holidays: leave.holidays(query.year) }));
  router.post('/api/holidays', ({ actor, body }) => ({ added: leave.addHolidays(actor, body) }));
  router.delete('/api/holidays/:id', ({ actor, params }) => leave.removeHoliday(actor, params.id));

  router.get('/api/attendance/status', ({ actor }) => attendance.status(actor));
  router.post('/api/attendance/check-in', ({ actor }) => attendance.checkIn(actor));
  router.post('/api/attendance/check-out', ({ actor }) => attendance.checkOut(actor));
  router.get('/api/attendance/month', ({ actor, query }) => attendance.month(actor, person(actor, query), query.month ?? policy.today().slice(0, 7)));
  router.get('/api/attendance/today', ({ actor }) => ({ people: attendance.today(actor) }));
  router.post('/api/attendance/corrections', ({ actor, body }) => created(attendance.correct(actor, body)));
  router.post('/api/attendance/corrections/:id/cancel', ({ actor, params }) => attendance.cancelCorrection(actor, params.id));
  router.delete('/api/attendance/:id', ({ actor, params }) => attendance.remove(actor, params.id));

  router.get('/api/approvals', ({ actor }) => ({
    approvals: approvals.pending(actor).map((entry) => ({ ...entry, department: people.find(entry.employee_id).department })),
  }));
  router.post('/api/approvals/:ref', ({ actor, params, body }) => {
    const match = /^([A-Z])([1-9][0-9]{0,14})$/.exec(params.ref);
    if (!match || !approvals.letters().includes(match[1])) throw new AppError(404, 'not_found', 'This request was not found.');
    return approvals.decide(actor, match[1], Number(match[2]), body);
  });
}
