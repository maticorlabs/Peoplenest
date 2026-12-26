import { randomToken, safeEqual, sha256 } from '../core/crypto.js';
import { localDate } from '../core/dates.js';

export const IDLE_MS = 12 * 3_600_000;
export const LIFETIME_MS = 7 * 86_400_000;

/** Sessions are stored as hash; the browser holds the only copy of the token. */
export function createSessions({ db, clock, settings }) {
  const actorFrom = (row) => ({
    userId: row.user_id,
    employeeId: row.employee_id,
    name: `${row.first_name} ${row.last_name}`,
    role: row.role,
    channel: 'web',
  });

  return {
    create(userId) {
      const token = randomToken();
      const csrf = randomToken(18);
      const now = clock.now();
      db.insert('sessions', {
        token_hash: sha256(token), user_id: userId, csrf, created_at: now, last_seen_at: now, expires_at: now + LIFETIME_MS,
      });
      return { token, csrf };
    },

    /** The signed-in person, or null. Ended employment and blocked accounts end the session at once. */
    find(token) {
      if (!token || token.length > 100) return null;
      const hash = sha256(token);
      const now = clock.now();
      const row = db.get(
        `SELECT s.csrf, s.last_seen_at, s.expires_at, u.id AS user_id, u.role, u.active, e.id AS employee_id,
                e.first_name, e.last_name, e.last_day
         FROM sessions s JOIN users u ON u.id = s.user_id JOIN employees e ON e.id = u.employee_id
         WHERE s.token_hash = ?`, hash,
      );
      if (!row) return null;
      const ended = row.last_day && row.last_day < localDate(now, settings.get('timezone'));
      if (!row.active || ended || row.expires_at <= now || row.last_seen_at + IDLE_MS <= now) {
        db.run('DELETE FROM sessions WHERE token_hash = ?', hash);
        return null;
      }
      if (now - row.last_seen_at > 60_000) db.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', now, hash);
      return { hash, csrf: row.csrf, actor: actorFrom(row), checkCsrf: (value) => safeEqual(value ?? '', row.csrf) };
    },

    end: (hash) => db.run('DELETE FROM sessions WHERE token_hash = ?', hash),
    endAll: (userId, exceptHash = '') => db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, exceptHash),
  };
}
