import { AppError } from '../core/errors.js';
import { Reply } from './router.js';

const WEBHOOK_LIMIT = 3 * 1024 * 1024;

export function whatsappRoutes(router, app) {
  const { links, inbox, connection } = app.whatsapp;

  router.get('/webhook/whatsapp', ({ query }) => {
    const challenge = inbox.verify(query);
    if (challenge === null) throw new AppError(403, 'verify_token', 'The verification token is not correct.');
    return new Reply(200, challenge, { 'content-type': 'text/plain; charset=utf-8' });
  }, { open: true, foreign: true });
  router.post('/webhook/whatsapp', ({ request, body }) => {
    inbox.receive(body, request.headers['x-hub-signature-256']);
  }, { open: true, foreign: true, body: 'raw', max: WEBHOOK_LIMIT });

  router.get('/api/profile/whatsapp', ({ actor }) => links.state(actor));
  router.post('/api/profile/whatsapp', ({ actor }) => links.createCode(actor), { body: 'none' });
  router.delete('/api/profile/whatsapp', ({ actor }) => links.unlinkOwn(actor));
  router.delete('/api/employees/:id/whatsapp', ({ actor, params }) => links.unlink(actor, params.id));

  router.get('/api/whatsapp', ({ actor }) => connection.read(actor));
  router.patch('/api/whatsapp', ({ actor, body }) => connection.change(actor, body));
  router.post('/api/whatsapp/test', ({ actor }) => connection.test(actor), { body: 'none' });
  router.post('/api/whatsapp/register', ({ actor, body }) => connection.register(actor, body));
  router.post('/api/whatsapp/messages/:id/retry', ({ actor, params }) => connection.retry(actor, params.id), { body: 'none' });
}
