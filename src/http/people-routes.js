import { MAX_FILE } from '../domain/documents.js';
import { parse, v } from '../core/validate.js';
import { created, download } from './router.js';

const CSV_LIMIT = 3 * 1024 * 1024;

export function peopleRoutes(router, app) {
  const { people, departments, positions, documents, peopleCsv } = app;

  router.get('/api/employees', ({ actor, query }) => ({ employees: people.list(actor, query) }));
  router.post('/api/employees', ({ actor, body }) => created(people.create(actor, body)));
  router.get('/api/employees/:id', ({ actor, params }) => people.read(actor, params.id));
  router.patch('/api/employees/:id', ({ actor, params, body }) => people.change(actor, params.id, body));
  router.patch('/api/profile', ({ actor, body }) => people.changeOwn(actor, body));
  router.get('/api/orgchart', () => ({ people: people.orgchart() }));

  for (const [path, list] of [['departments', departments], ['positions', positions]]) {
    router.get(`/api/${path}`, () => ({ [path]: list.list() }));
    router.post(`/api/${path}`, ({ actor, body }) => created(list.create(actor, body)));
    router.patch(`/api/${path}/:id`, ({ actor, params, body }) => list.change(actor, params.id, body));
    router.delete(`/api/${path}/:id`, ({ actor, params }) => list.remove(actor, params.id));
  }

  router.get('/api/employees/:id/documents', ({ actor, params }) => ({ documents: documents.listOfEmployee(actor, params.id) }));
  router.post('/api/employees/:id/documents', ({ actor, params, query, body }) => created(
    documents.addToEmployee(actor, params.id, { name: query.name, content: body, visible: query.visible === '1' }),
  ), { body: 'raw', max: MAX_FILE });
  router.get('/api/documents/:id', ({ actor, params }) => {
    const file = documents.open(actor, params.id);
    return download(file.name, file.mime, file.content);
  });
  router.patch('/api/documents/:id', ({ actor, params, body }) => {
    documents.setVisible(actor, params.id, parse({ visible_to_employee: v.bool() }, body).visible_to_employee);
  });
  router.delete('/api/documents/:id', ({ actor, params }) => documents.remove(actor, params.id));

  router.post('/api/import', ({ actor, query, body }) => peopleCsv.run(actor, body, { commit: query.commit === '1' }), { body: 'raw', max: CSV_LIMIT });
  router.get('/api/export/employees', ({ actor }) => download('employees.csv', 'text/csv; charset=utf-8', peopleCsv.export(actor)));
}
