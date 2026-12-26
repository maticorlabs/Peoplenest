import { forbidden } from '../core/errors.js';

const WEEK = 7 * 86_400;

export function accountRoutes(router, app) {
  const { accounts, company, auditView } = app;
  const signedIn = (cookie, { token, csrf }) => {
    cookie(token, WEEK);
    return { ok: true, csrf };
  };

  router.post('/api/setup', async ({ body, direct, cookie }) => {
    if (!direct) throw forbidden('The set-up is only possible directly on the PC on which Peoplenest runs, at http://localhost.');
    return signedIn(cookie, await accounts.setup(body, (actor) => app.hooks.companyCreated.forEach((hook) => hook(actor))));
  }, { open: true });
  router.post('/api/session', async ({ body, cookie, session }) => {
    const next = await accounts.signIn(body);
    if (session) app.sessions.end(session.hash);
    return signedIn(cookie, next);
  }, { open: true });
  router.post('/api/password', async ({ actor, session, body }) => {
    await accounts.changePassword(actor, session.hash, body);
  });

  router.get('/api/invitations/:token', ({ params }) => accounts.inspectLink(params.token), { open: true });
  router.post('/api/invitations/:token', async ({ params, body, cookie }) => signedIn(cookie, await accounts.acceptLink(params.token, body)), { open: true });

  router.post('/api/employees/:id/account', ({ actor, params, body }) => ({ ...accounts.createLink(actor, params.id, body), public_url: app.settings.get('public_url') || null }));
  router.get('/api/users', ({ actor }) => ({ users: accounts.list(actor) }));
  router.patch('/api/users/:id', ({ actor, params, body }) => accounts.change(actor, params.id, body));

  router.get('/api/settings', ({ actor }) => company.read(actor));
  router.patch('/api/settings', ({ actor, body }) => company.change(actor, body));
  router.get('/api/audit', ({ actor, query }) => auditView.read(actor, query));
}
