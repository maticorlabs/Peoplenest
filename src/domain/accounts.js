import { changesBetween } from '../core/audit.js';
import { hashPassword, randomToken, sha256, verifyPassword } from '../core/crypto.js';
import { isZone } from '../core/dates.js';
import { AppError, conflict, forbidden, invalidField, notFound } from '../core/errors.js';
import { isCurrency } from '../core/money.js';
import { isStaff } from '../core/policy.js';
import { parse, v } from '../core/validate.js';
import { text } from '../whatsapp/texts/index.js';

export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60_000;
export const LINK_MS = 7 * 86_400_000;
const PARALLEL = 4;
const WAITING = 40;

export const loginField = (options) => v.text(80, {
  min: 3, pattern: /^[\p{L}\p{N}._@+-]+$/u, hint: 'Only letters, digits and . _ @ + - without spaces.', ...options,
});
const newPassword = v.secret(10, 200);

function checkPassword(password, login) {
  const plain = password.toLowerCase();
  if (new Set(plain).size < 5) throw invalidField('password', 'Please use at least five different characters.');
  if (login && plain.includes(login.toLowerCase())) throw invalidField('password', 'The password must not contain the sign-in name.');
  if (/^(password|passwort|qwerty|letmein|welcome|peoplenest|1234567890)/.test(plain)) {
    throw invalidField('password', 'This password is easy to guess. Please choose another one.');
  }
}

export function createAccounts({ db, clock, settings, sessions, policy, audit, notifications, hooks, scrypt }) {
  // Password hashing is expensive on purpose; a flood of attempts must not block the PC.
  let running = 0;
  const queue = [];
  async function costly(work) {
    if (running >= PARALLEL) {
      if (queue.length >= WAITING) throw new AppError(429, 'busy', 'Too many sign-ins at the moment. Please try again shortly.');
      await new Promise((resolve) => { queue.push(resolve); });
    } else running++;
    try {
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  }
  const hash = (password) => costly(() => hashPassword(password, scrypt));
  let decoy = null;

  const needsSetup = () => !db.value('SELECT 1 FROM users LIMIT 1');
  const userOf = (employeeId) => db.get('SELECT * FROM users WHERE employee_id = ?', employeeId);

  const actorOf = (user, channel = 'web') => {
    const person = db.get('SELECT first_name, last_name FROM employees WHERE id = ?', user.employee_id);
    return { userId: user.id, employeeId: user.employee_id, role: user.role, name: `${person.first_name} ${person.last_name}`, channel };
  };

  const loginFree = (login, exceptId = 0) => {
    if (![undefined, exceptId].includes(db.idByName('users', 'login', login))) {
      throw invalidField('login', 'This sign-in name is already used.');
    }
  };

  /** Administrators who can really sign in, apart from one. */
  const otherAdmins = (userId) => policy.withAccess(
    db.all("SELECT employee_id FROM users WHERE role = 'admin' AND id <> ?", userId).map((row) => row.employee_id),
  ).filter((id) => !policy.isDemo(id)).length;

  function linkRow(token) {
    const row = db.get(
      `SELECT l.id, l.purpose, u.id AS user_id, u.login, u.employee_id, e.first_name, e.last_name
       FROM access_links l JOIN users u ON u.id = l.user_id JOIN employees e ON e.id = u.employee_id
       WHERE l.token_hash = ? AND l.used_at IS NULL AND l.expires_at > ? AND u.active = 1
         AND (e.last_day IS NULL OR e.last_day >= ?)`,
      sha256(token), clock.now(), policy.today(),
    );
    if (!row) throw new AppError(404, 'not_found', 'This link is not valid any more. Please ask HR for a new one.');
    return row;
  }

  return {
    needsSetup,
    userOf,
    actorOf,

    async setup(input, afterCreate) {
      if (!needsSetup()) throw conflict('Peoplenest is already set up. Please sign in.', 'already_set_up');
      const data = parse({
        company_name: v.text(120),
        currency: v.text(3),
        timezone: v.text(60),
        working_days: v.list(v.int(1, 7), 7),
        first_name: v.text(80),
        last_name: v.text(80),
        hire_date: v.date({ optional: true }),
        login: loginField(),
        password: newPassword,
      }, input);
      if (!isCurrency(data.currency)) throw invalidField('currency', 'Please use a currency code such as EUR, USD or INR.');
      if (!isZone(data.timezone)) throw invalidField('timezone', 'This time zone is not known.');
      if (!data.working_days.length) throw invalidField('working_days', 'Please choose at least one day.');
      checkPassword(data.password, data.login);
      const password_hash = await hash(data.password);
      return db.tx(() => {
        if (!needsSetup()) throw conflict('Peoplenest is already set up. Please sign in.', 'already_set_up');
        settings.set({
          company_name: data.company_name, currency: data.currency, timezone: data.timezone,
          working_days: [...new Set(data.working_days)].sort(),
        });
        const now = clock.now();
        const employeeId = db.insert('employees', {
          number: '1', first_name: data.first_name, last_name: data.last_name, employment_type: 'full_time',
          weekly_minutes: 2400, hire_date: data.hire_date ?? policy.today(), created_at: now, updated_at: now,
        });
        const userId = db.insert('users', {
          employee_id: employeeId, login: data.login, password_hash, role: 'admin', created_at: now, last_login_at: now,
        });
        const actor = actorOf(userOf(employeeId));
        audit(actor, 'setup', 'company', null, { changes: { company_name: [null, data.company_name] } });
        afterCreate?.(actor);
        return sessions.create(userId);
      });
    },

    /** The answer is the same for unknown names, wrong passwords and locked accounts. */
    async signIn(input) {
      const { login, password } = parse({ login: v.text(80), password: v.secret(1, 200) }, input);
      const refused = () => new AppError(401, 'sign_in_failed', 'Sign-in name or password is wrong. After five wrong attempts an account is locked for 15 minutes.');
      const now = clock.now();
      // The attempt is counted before the slow check, so parallel attempts cannot slip through.
      const user = db.tx(() => {
        const row = db.get('SELECT * FROM users WHERE id = ?', db.idByName('users', 'login', login));
        if (!row?.password_hash || (row.locked_until ?? 0) > now) return null;
        const attempts = (row.locked_until ? 0 : row.failed_attempts) + 1;
        db.update('users', row.id, { failed_attempts: attempts, locked_until: attempts >= MAX_ATTEMPTS ? now + LOCK_MS : null });
        return row;
      });
      if (!user) {
        decoy ??= await hash(randomToken());
        await costly(() => verifyPassword(password, decoy));
        throw refused();
      }
      const right = await costly(() => verifyPassword(password, user.password_hash));
      if (!right) {
        const locked = db.value('SELECT locked_until FROM users WHERE id = ?', user.id);
        if (locked) audit(null, 'locked', 'account', user.id, { employeeId: user.employee_id });
        throw refused();
      }
      return db.tx(() => {
        // During the slow check the password may have been changed or a backup restored.
        if (db.value('SELECT password_hash FROM users WHERE id = ?', user.id) !== user.password_hash) throw refused();
        db.update('users', user.id, { failed_attempts: 0, locked_until: null, last_login_at: clock.now() });
        const session = sessions.create(user.id);
        // Refuses blocked accounts and people who have left.
        if (!sessions.find(session.token)) throw refused();
        return session;
      });
    },

    async changePassword(actor, sessionHash, input) {
      const data = parse({ current: v.secret(1, 200), password: newPassword }, input);
      // Wrong attempts count like those of the sign-in, otherwise an unattended session could be used for guessing.
      const user = db.tx(() => {
        const row = db.get('SELECT * FROM users WHERE id = ?', actor.userId);
        if ((row.locked_until ?? 0) > clock.now()) throw invalidField('current', 'Too many wrong attempts. Please try again in 15 minutes.');
        const attempts = (row.locked_until ? 0 : row.failed_attempts) + 1;
        db.update('users', row.id, { failed_attempts: attempts, locked_until: attempts >= MAX_ATTEMPTS ? clock.now() + LOCK_MS : null });
        return row;
      });
      if (!(await costly(() => verifyPassword(data.current, user.password_hash)))) {
        if (db.value('SELECT locked_until FROM users WHERE id = ?', user.id)) {
          sessions.endAll(user.id);
          audit(null, 'locked', 'account', user.id, { employeeId: user.employee_id });
        }
        throw invalidField('current', 'The present password is wrong.');
      }
      db.update('users', user.id, { failed_attempts: 0, locked_until: null });
      checkPassword(data.password, user.login);
      const password_hash = await hash(data.password);
      db.tx(() => {
        if (db.value('SELECT password_hash FROM users WHERE id = ?', user.id) !== user.password_hash) throw conflict('The password has just been changed. Please sign in again.');
        db.update('users', user.id, { password_hash });
        sessions.endAll(user.id, sessionHash);
        audit(actor, 'password_changed', 'account', user.id, { employeeId: actor.employeeId });
      });
    },

    /** Creates the account if necessary and a one-time link with which the person sets the password. */
    createLink(actor, employeeId, input) {
      policy.requireStaff(actor);
      const { login } = parse({ login: loginField({ optional: true }) }, input);
      return db.tx(() => {
        const person = db.get('SELECT * FROM employees WHERE id = ?', employeeId);
        if (!person) throw notFound('This person');
        if (person.last_day && person.last_day < policy.today()) throw conflict('This person has left the company.');
        let user = userOf(employeeId);
        if (user && user.role !== 'employee' && actor.role !== 'admin') {
          throw forbidden('Only an administrator can create links for HR and administrators.');
        }
        if (user && user.role !== 'employee' && policy.isDemo(employeeId)) throw conflict('Demo people with rights of HR or administrators cannot sign in. Please use the simulator.');
        if (user && !user.active) throw conflict('This account is blocked. An administrator can allow it again.');
        if (!user) {
          if (!login) throw invalidField('login', 'Please enter a sign-in name.');
          loginFree(login);
          const id = db.insert('users', { employee_id: employeeId, login, role: 'employee', created_at: clock.now() });
          user = db.get('SELECT * FROM users WHERE id = ?', id);
          audit(actor, 'create', 'account', id, { employeeId, changes: { login: [null, login] } });
        }
        const token = randomToken();
        const purpose = user.password_hash ? 'reset' : 'invite';
        db.run('DELETE FROM access_links WHERE user_id = ?', user.id);
        db.insert('access_links', { token_hash: sha256(token), user_id: user.id, purpose, expires_at: clock.now() + LINK_MS });
        audit(actor, purpose === 'reset' ? 'reset_link' : 'invite_link', 'account', user.id, { employeeId });
        // Whoever creates the link could use it; therefore the person hears of it at once.
        if (purpose === 'reset') notifications.send([employeeId], { kind: 'account', link: '/profile', exceptId: actor.employeeId, text: text('notice.reset_link', { by: actor.name }) });
        return { token, purpose, login: user.login, expires_at: clock.now() + LINK_MS };
      });
    },

    inspectLink(token) {
      const row = linkRow(token);
      return { purpose: row.purpose, login: row.login, name: `${row.first_name} ${row.last_name}`, company: settings.get('company_name') };
    },

    async acceptLink(token, input) {
      const { password } = parse({ password: newPassword }, input);
      checkPassword(password, linkRow(token).login);
      const password_hash = await hash(password);
      return db.tx(() => {
        const row = linkRow(token);
        db.update('access_links', row.id, { used_at: clock.now() });
        db.update('users', row.user_id, { password_hash, failed_attempts: 0, locked_until: null, last_login_at: clock.now() });
        sessions.endAll(row.user_id);
        const actor = actorOf(userOf(row.employee_id));
        audit(actor, 'password_set', 'account', row.user_id, { employeeId: row.employee_id });
        if (row.purpose === 'reset') for (const hook of hooks.accessReset) hook(actor);
        return sessions.create(row.user_id);
      });
    },

    list(actor) {
      policy.requireAdmin(actor);
      const now = clock.now();
      return db.all(
        `SELECT u.id, u.employee_id, u.login, u.role, u.active, u.last_login_at, u.locked_until, u.password_hash IS NOT NULL AS has_password,
                e.first_name || ' ' || e.last_name AS name, e.last_day
         FROM users u JOIN employees e ON e.id = u.employee_id ORDER BY e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE`,
      ).map(({ locked_until, ...user }) => ({
        ...user, demo: policy.isDemo(user.employee_id), active: Boolean(user.active), has_password: Boolean(user.has_password), locked: (locked_until ?? 0) > now,
      }));
    },

    change(actor, userId, input) {
      policy.requireAdmin(actor);
      const data = parse({ role: v.oneOf(['employee', 'hr', 'admin']), active: v.bool(), login: loginField(), unlock: v.bool() }, input, { partial: true });
      const { unlock, ...values } = data;
      return db.tx(() => {
        const user = db.get('SELECT * FROM users WHERE id = ?', userId);
        if (!user) throw notFound('This account');
        const loses = user.role === 'admin' && ((values.role && values.role !== 'admin') || values.active === false);
        if (loses && otherAdmins(user.id) === 0) {
          throw conflict('This is the last administrator who can sign in. Please give another person this role first.', 'last_admin');
        }
        if (values.role && values.role !== user.role && policy.isDemo(user.employee_id)) throw conflict('The role of demo people cannot be changed.');
        if (values.login) loginFree(values.login, user.id);
        const row = { ...values, ...(values.active === undefined ? {} : { active: Number(values.active) }) };
        db.update('users', user.id, { ...row, ...(unlock ? { failed_attempts: 0, locked_until: null } : {}) });
        if (values.active === false) sessions.endAll(user.id);
        // A link that HR created for an employee must not open the account of an administrator later.
        const outdated = values.active === false || (values.role && values.role !== user.role);
        const linksEnded = outdated ? db.run('DELETE FROM access_links WHERE user_id = ? AND used_at IS NULL', user.id).changes : 0;
        audit(actor, 'change', 'account', user.id, {
          employeeId: user.employee_id, changes: { ...changesBetween(user, row), ...(unlock ? { unlocked: [false, true] } : {}) },
        });
        return { link_ended: linksEnded > 0 };
      });
    },

    /** Used when a last day is entered: the last administrator must not lock everybody out. */
    mayLeave(employeeId) {
      const user = userOf(employeeId);
      return !user || user.role !== 'admin' || otherAdmins(user.id) > 0;
    },

    isStaffAccount: (employeeId) => {
      const user = userOf(employeeId);
      return Boolean(user) && isStaff(user);
    },
  };
}
