import { client, testApp } from './app.js';

export const PASSWORD = 'sunny-harbour-42';

/** A set-up company with an administrator who is signed in. */
export async function company(options = {}, setup = {}) {
  const app = testApp(options);
  await app.listen(0);
  const admin = client(app);
  const reply = await admin.post('/api/setup', {
    company_name: 'Lindenwerk', currency: 'EUR', timezone: 'Europe/Berlin', working_days: [1, 2, 3, 4, 5],
    first_name: 'Nora', last_name: 'Admin', hire_date: '2020-01-01', login: 'nora', password: PASSWORD, ...setup,
  });
  if (reply.status !== 200) throw new Error(reply.text);
  admin.setCsrf(reply.data.csrf);
  app.adminId = app.db.value("SELECT employee_id FROM users WHERE login = 'nora'");

  /** Moves the clock and keeps everybody signed in. */
  app.travel = (time) => {
    app.clock.set(time);
    app.db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ?', app.clock.now(), app.clock.now() + 7 * 86_400_000);
  };

  /** Adds a person directly; `role` also creates an account. */
  app.addPerson = async (first, { role = 'employee', account = true, ...values } = {}) => {
    const number = String(100 + app.db.value('SELECT count(*) FROM employees'));
    const id = app.db.insert('employees', {
      number, first_name: first, last_name: 'Muster', employment_type: 'full_time', weekly_minutes: 2400,
      hire_date: '2024-01-01', created_at: 0, updated_at: 0, ...values,
    });
    if (!account) return { id };
    const userId = app.db.insert('users', {
      employee_id: id, login: first.toLowerCase(), role, created_at: 0,
      password_hash: app.db.value("SELECT password_hash FROM users WHERE login = 'nora'"),
    });
    const { token, csrf } = app.sessions.create(userId);
    const web = client(app);
    web.use(token, csrf);
    return { id, userId, web, actor: app.accounts.actorOf(app.accounts.userOf(id)) };
  };
  return { app, admin };
}
