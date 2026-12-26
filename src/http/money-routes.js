import { MAX_FILE } from '../domain/documents.js';
import { CATEGORIES } from '../domain/expenses.js';
import { created, download } from './router.js';

export function moneyRoutes(router, app) {
  const { payroll, expenses } = app;

  router.get('/api/components', ({ actor }) => ({ components: payroll.components(actor) }));
  router.post('/api/components', ({ actor, body }) => created(payroll.createComponent(actor, body)));
  router.patch('/api/components/:id', ({ actor, params, body }) => payroll.changeComponent(actor, params.id, body));

  router.get('/api/employees/:id/salary', ({ actor, params }) => payroll.payOf(actor, params.id));
  router.post('/api/employees/:id/salary', ({ actor, params, body }) => created(payroll.setSalary(actor, params.id, body)));
  router.delete('/api/salaries/:id', ({ actor, params }) => payroll.removeSalary(actor, params.id));
  router.post('/api/employees/:id/components', ({ actor, params, body }) => payroll.assignComponent(actor, params.id, body));

  router.get('/api/payroll/runs', ({ actor }) => ({ runs: payroll.runs(actor) }));
  router.post('/api/payroll/runs', ({ actor, body }) => created(payroll.create(actor, body)));
  router.get('/api/payroll/runs/:id', ({ actor, params }) => payroll.read(actor, params.id));
  router.delete('/api/payroll/runs/:id', ({ actor, params }) => payroll.remove(actor, params.id));
  router.post('/api/payroll/runs/:id/calculate', ({ actor, params }) => payroll.recalculate(actor, params.id), { body: 'none' });
  router.post('/api/payroll/runs/:id/approve', ({ actor, params }) => payroll.approve(actor, params.id), { body: 'none' });
  router.post('/api/payroll/runs/:id/extras', ({ actor, params, body }) => created(payroll.addExtra(actor, params.id, body)));
  router.delete('/api/payroll/extras/:id', ({ actor, params }) => payroll.removeExtra(actor, params.id));
  router.get('/api/payroll/runs/:id/csv', ({ actor, params }) => {
    const file = payroll.csv(actor, params.id);
    return download(file.name, 'text/csv; charset=utf-8', file.content);
  });
  router.get('/api/payslips', ({ actor }) => ({ payslips: payroll.ownSlips(actor.employeeId) }));
  router.get('/api/payslips/:id', ({ actor, params }) => payroll.slip(actor, params.id));

  router.get('/api/expenses', ({ actor, query }) => ({
    categories: CATEGORIES, expenses: query.scope === 'all' ? expenses.all(actor, query.status) : expenses.mine(actor),
  }));
  router.post('/api/expenses', ({ actor, body }) => created(expenses.create(actor, body)));
  router.get('/api/expenses/:id', ({ actor, params }) => expenses.read(actor, params.id));
  router.post('/api/expenses/:id/receipts', ({ actor, params, query, body }) => created(
    expenses.addReceipt(actor, params.id, { name: query.name, content: body }),
  ), { body: 'raw', max: MAX_FILE });
  router.post('/api/expenses/:id/cancel', ({ actor, params }) => expenses.cancel(actor, params.id), { body: 'none' });
  router.post('/api/expenses/:id/paid', ({ actor, params }) => expenses.markPaid(actor, params.id), { body: 'none' });
}
