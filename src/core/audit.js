// Who changed what. Sensitive values are noted as changed, but not repeated.
const HIDDEN = new Set(['national_id', 'bank_account', 'password', 'token']);

/** Differences between two rows, limited to the given names. */
export function changesBetween(before, after, names = Object.keys(after)) {
  const changes = {};
  for (const name of names) {
    const from = before?.[name] ?? null;
    const to = after?.[name] ?? null;
    if (from === to) continue;
    changes[name] = HIDDEN.has(name) ? ['hidden', 'hidden'] : [from, to];
  }
  return changes;
}

/** For entries that no signed-in person causes. */
export const systemActor = { userId: null, employeeId: null, name: 'System', channel: 'system' };

export function createAudit({ db, clock }) {
  return function audit(actor, action, entity, entityId, { employeeId = null, changes = null } = {}) {
    db.insert('audit_log', {
      at: clock.now(),
      actor_user_id: actor?.userId ?? null,
      actor_name: actor?.name ?? 'System',
      channel: actor?.channel ?? 'system',
      action,
      entity,
      entity_id: entityId ?? null,
      employee_id: employeeId,
      changes: changes && Object.keys(changes).length ? JSON.stringify(changes) : null,
    });
  };
}
