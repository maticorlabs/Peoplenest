import { created, download } from './router.js';

const number = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value));

export function teamRoutes(router, app) {
  const { announcements, tickets, development: { goals, reviews }, reports } = app;

  router.get('/api/announcements', ({ actor, query }) => ({ announcements: announcements.list(actor, { all: query.scope === 'all' }) }));
  router.post('/api/announcements', ({ actor, body }) => created(announcements.publish(actor, body)));
  router.post('/api/announcements/:id/seen', ({ actor, params }) => announcements.markSeen(actor, params.id), { body: 'none' });
  router.delete('/api/announcements/:id', ({ actor, params }) => announcements.remove(actor, params.id));

  router.get('/api/tickets', ({ actor, query }) => ({ tickets: query.scope === 'all' ? tickets.all(actor, query.status) : tickets.mine(actor) }));
  router.post('/api/tickets', ({ actor, body }) => created(tickets.ask(actor, body)));
  router.get('/api/tickets/:id', ({ actor, params }) => tickets.read(actor, params.id));
  router.post('/api/tickets/:id/messages', ({ actor, params, body }) => created(tickets.reply(actor, params.id, body)));
  router.post('/api/tickets/:id/close', ({ actor, params }) => tickets.close(actor, params.id), { body: 'none' });

  router.get('/api/goals', ({ actor, query }) => ({ goals: goals.list(actor, number(query.employee_id, actor.employeeId)) }));
  router.post('/api/employees/:id/goals', ({ actor, params, body }) => created(goals.create(actor, params.id, body)));
  router.patch('/api/goals/:id', ({ actor, params, body }) => goals.change(actor, params.id, body));

  router.get('/api/review-cycles', ({ actor }) => ({ cycles: reviews.cycles(actor) }));
  router.post('/api/review-cycles', ({ actor, body }) => created(reviews.start(actor, body)));
  router.delete('/api/review-cycles/:id', ({ actor, params }) => reviews.removeCycle(actor, params.id));
  router.get('/api/reviews', ({ actor, query }) => ({
    reviews: query.scope === 'team' ? reviews.team(actor, number(query.cycle_id, null)) : reviews.list(actor, number(query.employee_id, actor.employeeId)),
  }));
  router.post('/api/reviews/:id/self', ({ actor, params, body }) => reviews.saveSelf(actor, params.id, body));
  router.post('/api/reviews/:id/assessment', ({ actor, params, body }) => reviews.assess(actor, params.id, body));
  router.post('/api/reviews/:id/acknowledge', ({ actor, params }) => reviews.acknowledge(actor, params.id), { body: 'none' });

  router.get('/api/reports', ({ actor }) => ({ reports: reports.list(actor) }));
  router.get('/api/reports/:name', ({ actor, params, query }) => reports.read(actor, params.name, query.period));
  router.get('/api/reports/:name/csv', ({ actor, params, query }) => {
    const file = reports.csv(actor, params.name, query.period);
    return download(file.name, 'text/csv; charset=utf-8', file.content);
  });
}
