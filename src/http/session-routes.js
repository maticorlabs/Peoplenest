/** What the interface needs to know at its start, and signing out. */
export function sessionRoutes(router, app) {
  const { settings, policy, accounts } = app;
  router.get('/api/session', ({ session, direct }) => {
    const base = {
      signed_in: Boolean(session),
      needs_setup: accounts.needsSetup(),
      setup_here: direct,
      company: settings.get('company_name'),
      version: app.interfaceVersion,
    };
    if (!session) return base;
    const { actor } = session;
    return {
      ...base,
      csrf: session.csrf,
      user: { name: actor.name, role: actor.role, employee_id: actor.employeeId, has_team: policy.teamOf(actor.employeeId).length > 0 },
      currency: settings.get('currency'),
      timezone: settings.get('timezone'),
      working_days: settings.get('working_days'),
      today: policy.today(),
      demo: app.demo.present(),
    };
  }, { open: true });

  router.delete('/api/session', ({ session, cookie }) => {
    app.sessions.end(session.hash);
    cookie('', 0);
  });
}
