const DAY = 86_400_000;

/** Daily work: backup first, then deleting what is not needed any longer. */
export function createMaintenance({ db, clock, policy, backups, log }) {
  let cleaned = null;

  function clean() {
    const now = clock.now();
    return db.tx(() => {
      db.run('DELETE FROM sessions WHERE expires_at < ?', now);
      db.run('DELETE FROM access_links WHERE expires_at < ? OR used_at < ?', now, now - 7 * DAY);
      db.run('DELETE FROM payslip_links WHERE expires_at < ?', now);
      db.run('DELETE FROM wa_link_codes WHERE expires_at < ?', now);
      db.run('DELETE FROM wa_code_attempts WHERE at < ?', now - DAY);
      db.run('DELETE FROM wa_dialogs WHERE expires_at < ?', now - DAY);
      // Used links are worthless, but they do not belong into the history either.
      db.run("UPDATE wa_outbox SET body = NULL WHERE created_at < ? AND body LIKE '%/p/%'", now - DAY);
      db.run('UPDATE wa_inbound SET body = NULL, media_id = NULL, phone = NULL, wa_user_id = NULL WHERE received_at < ?', now - 30 * DAY);
      db.run('UPDATE wa_outbox SET body = NULL, phone = NULL, wa_user_id = NULL WHERE created_at < ?', now - 30 * DAY);
      db.run('DELETE FROM notifications WHERE read_at < ?', now - 180 * DAY);
      const today = policy.today();
      db.run('DELETE FROM wa_links WHERE employee_id IN (SELECT id FROM employees WHERE last_day < ?)', today);
    });
  }

  return {
    clean,
    tick() {
      backups.daily();
      const today = policy.today();
      if (cleaned === today) return;
      try {
        clean();
        cleaned = today;
      } catch (error) {
        log('error', 'maintenance_failed', { error: String(error.stack ?? error) });
      }
    },
  };
}
