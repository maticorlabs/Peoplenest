import { download, Reply } from './router.js';

const LARGEST_BACKUP = 300 * 1024 * 1024;

/** Backups and demo data. */
export function operationRoutes(router, app) {
  const { backups, demo } = app;
  router.get('/api/backups', ({ actor }) => backups.list(actor));
  router.post('/api/backups', ({ actor }) => new Reply(201, backups.create(actor)), { body: 'none' });
  router.get('/api/backups/:name', ({ actor, params }) => {
    const file = backups.download(actor, params.name);
    return download(file.name, 'application/octet-stream', file.content);
  });
  router.post('/api/backups/:name/restore', ({ actor, params }) => backups.restore(actor, params.name), { body: 'none' });
  router.post('/api/restore', ({ actor, body }) => backups.restoreUpload(actor, body), { body: 'raw', max: LARGEST_BACKUP, allowed: (actor) => actor.role === 'admin' });

  router.get('/api/demo', ({ actor }) => demo.state(actor));
  router.post('/api/demo', ({ actor }) => demo.load(actor), { body: 'none' });
  router.delete('/api/demo', ({ actor }) => demo.remove(actor));
}
