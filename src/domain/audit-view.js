const PAGE = 50;

/** Reading the audit log, newest first. */
export function createAuditView({ db, policy }) {
  return {
    read(actor, { before, employee_id: employeeId, entity }) {
      policy.requireAdmin(actor);
      const limit = Number(before) || Number.MAX_SAFE_INTEGER;
      const person = Number(employeeId) || null;
      const rows = db.all(
        `SELECT a.*, e.first_name || ' ' || e.last_name AS employee_name FROM audit_log a LEFT JOIN employees e ON e.id = a.employee_id
         WHERE a.id < ? AND (? IS NULL OR a.employee_id = ?) AND (? IS NULL OR a.entity = ?) ORDER BY a.id DESC LIMIT ?`,
        limit, person, person, entity || null, entity || null, PAGE + 1,
      );
      return {
        entries: rows.slice(0, PAGE).map(({ changes, ...row }) => ({ ...row, changes: changes ? JSON.parse(changes) : null })),
        more: rows.length > PAGE,
      };
    },
  };
}
