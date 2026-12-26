import { decrypt, encrypt } from '../core/crypto.js';

export const SECRET_NAMES = ['wa_token', 'wa_app_secret', 'wa_verify_token', 'claude_key'];

/** Service tokens, encrypted with the master key. */
export function createSecrets({ db, clock, key }) {
  const known = (name) => {
    if (!SECRET_NAMES.includes(name)) throw new Error(`unknown secret ${name}`);
  };
  const get = (name) => {
    known(name);
    const row = db.get('SELECT value FROM secrets WHERE name = ?', name);
    if (!row) return null;
    try {
      return decrypt(key, name, row.value);
    } catch {
      return null;
    }
  };
  return {
    get,
    set(name, value) {
      known(name);
      if (value === null) db.run('DELETE FROM secrets WHERE name = ?', name);
      else {
        db.run('INSERT INTO secrets (name, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
          name, encrypt(key, name, value), clock.now());
      }
    },
    /** missing, saved, or unreadable (for example after moving a backup to another PC) */
    state(name) {
      if (!db.value('SELECT 1 FROM secrets WHERE name = ?', name)) return 'missing';
      return get(name) === null ? 'unreadable' : 'saved';
    },
  };
}
