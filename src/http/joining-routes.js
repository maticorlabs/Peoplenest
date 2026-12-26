import { parse, v } from '../core/validate.js';
import { MAX_FILE } from '../domain/documents.js';
import { created } from './router.js';

export function joiningRoutes(router, app) {
  const { recruitment, tasks, notifications } = app;

  router.get('/api/candidates', ({ actor, query }) => ({ candidates: recruitment.list(actor, query) }));
  router.post('/api/candidates', ({ actor, body }) => created(recruitment.create(actor, body)));
  router.get('/api/candidates/:id', ({ actor, params }) => recruitment.read(actor, params.id));
  router.patch('/api/candidates/:id', ({ actor, params, body }) => recruitment.change(actor, params.id, body));
  router.delete('/api/candidates/:id', ({ actor, params }) => recruitment.remove(actor, params.id));
  router.post('/api/candidates/:id/notes', ({ actor, params, body }) => created(recruitment.addNote(actor, params.id, body)));
  router.post('/api/candidates/:id/documents', ({ actor, params, query, body }) => created(
    recruitment.addDocument(actor, params.id, { name: query.name, content: body }),
  ), { body: 'raw', max: MAX_FILE });
  router.post('/api/candidates/:id/convert', ({ actor, params, body }) => ({ employee_id: recruitment.convert(actor, params.id, body) }));

  router.get('/api/templates', ({ actor }) => ({ templates: tasks.templates(actor) }));
  router.post('/api/templates', ({ actor, body }) => created(tasks.createTemplate(actor, body)));
  router.patch('/api/templates/:id', ({ actor, params, body }) => tasks.changeTemplate(actor, params.id, body));
  router.delete('/api/templates/:id', ({ actor, params }) => tasks.removeTemplate(actor, params.id));
  router.get('/api/checklists', ({ actor }) => ({ checklists: tasks.checklists(actor) }));
  router.post('/api/checklists', ({ actor, body }) => created(tasks.start(actor, body)));
  router.delete('/api/checklists/:id', ({ actor, params }) => tasks.removeChecklist(actor, params.id));

  router.get('/api/tasks', ({ actor, query }) => ({ tasks: tasks.mine(actor, { done: query.done === '1' }) }));
  router.post('/api/tasks', ({ actor, body }) => created(tasks.create(actor, body)));
  router.post('/api/tasks/:id/done', ({ actor, params, body }) => {
    tasks.setDone(actor, params.id, parse({ done: v.bool() }, body).done);
  });
  router.get('/api/employees/:id/tasks', ({ actor, params }) => ({ tasks: tasks.ofPerson(actor, params.id) }));

  router.get('/api/notifications', ({ actor }) => notifications.list(actor));
  router.post('/api/notifications/read', ({ actor, body }) => notifications.markRead(actor, body));
}
