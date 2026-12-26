import { parse, v } from '../core/validate.js';

/** Notices in the web application. The WhatsApp part listens to `hooks.noticed`. */
export function createNotifications({ db, clock, hooks, policy }) {
  let quiet = false;
  return {
    /** While demo data are loaded, real people hear nothing of it. */
    quietly(work) {
      quiet = true;
      try {
        return work();
      } finally {
        quiet = false;
      }
    },

    /** `hint` is added only where people can answer by text message. */
    send(recipients, { kind, text, link = null, hint = null, exceptId = null, whatsapp = true }) {
      for (const employeeId of new Set(recipients)) {
        if (employeeId === exceptId || (quiet && !policy.isDemo(employeeId))) continue;
        db.insert('notifications', { employee_id: employeeId, kind, text, link, created_at: clock.now() });
        if (whatsapp) for (const hook of hooks.noticed) hook(employeeId, { kind, text, hint });
      }
    },
    /** Only through WhatsApp, for texts that the web application shows elsewhere. */
    message(recipients, text, exceptId = null) {
      for (const employeeId of new Set(recipients)) {
        if (employeeId !== exceptId) for (const hook of hooks.noticed) hook(employeeId, { kind: 'news', text, hint: null });
      }
    },
    list(actor) {
      return {
        unread: db.value('SELECT count(*) FROM notifications WHERE employee_id = ? AND read_at IS NULL', actor.employeeId),
        notifications: db.all('SELECT id, kind, text, link, created_at, read_at FROM notifications WHERE employee_id = ? ORDER BY id DESC LIMIT 60', actor.employeeId),
      };
    },
    /** Only the own notices up to the newest one the person has seen. */
    markRead(actor, input) {
      const { up_to: upTo } = parse({ up_to: v.id() }, input);
      db.run('UPDATE notifications SET read_at = ? WHERE employee_id = ? AND id <= ? AND read_at IS NULL', clock.now(), actor.employeeId, upTo);
    },
  };
}
