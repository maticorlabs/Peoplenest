import { MAX_FILE } from '../domain/documents.js';

/** Simulator and the optional interpreter. */
export function assistantRoutes(router, app) {
  const { simulator, claude } = app.whatsapp;
  router.get('/api/simulator', ({ actor }) => ({ people: simulator.people(actor) }));
  router.get('/api/simulator/:id', ({ actor, params }) => ({ messages: simulator.read(actor, params.id) }));
  router.post('/api/simulator', async ({ actor, body }) => ({ messages: await simulator.send(actor, body) }));
  router.post('/api/simulator/:id/file', async ({ actor, params, body }) => ({ messages: await simulator.sendFile(actor, params.id, body) }), { body: 'raw', max: MAX_FILE });
  router.delete('/api/simulator/:id', ({ actor, params }) => simulator.clear(actor, params.id));

  router.get('/api/claude', ({ actor }) => claude.read(actor));
  router.patch('/api/claude', ({ actor, body }) => claude.change(actor, body));
  router.post('/api/claude/test', ({ actor, body }) => claude.test(actor, body));
}
