import { randomToken, sha256 } from '../core/crypto.js';
import { conflict } from '../core/errors.js';

export const LINK_MS = 10 * 60_000;

/** Links that open one payslip once, for people who are not signed in on their phone. */
export function createPayslipLinks({ db, clock, settings, payroll, policy, audit }) {
  const find = (token) => {
    const row = db.get(
      `SELECT l.payslip_id, p.employee_id FROM payslip_links l JOIN payslips p ON p.id = l.payslip_id
       WHERE l.token_hash = ? AND l.used_at IS NULL AND l.expires_at > ?`, sha256(String(token)), clock.now(),
    );
    return row && policy.withAccess([row.employee_id]).length ? row : null;
  };
  return {
    create(actor, payslipId, localAddress = null) {
      const base = settings.get('public_url') || localAddress;
      if (!base) throw conflict('Payslips cannot be opened by phone yet, because the public address is not entered in the company settings.');
      const slip = payroll.slip({ ...actor, role: 'employee' }, payslipId); // only the own one, also for HR
      db.run('DELETE FROM payslip_links WHERE payslip_id = ?', payslipId);
      const token = randomToken(32);
      db.insert('payslip_links', { token_hash: sha256(token), payslip_id: payslipId, expires_at: clock.now() + LINK_MS });
      audit(actor, 'create', 'payslip_link', payslipId, { employeeId: actor.employeeId, changes: { month: [slip.month, slip.month] } });
      return { url: `${base}/p/${token}`, month: slip.month };
    },
    /** Does not use up the link, so that a preview of the messenger does no harm. */
    valid: (token) => find(token) !== null,
    open(token) {
      return db.tx(() => {
        const row = find(token);
        if (!row) return null;
        db.run('UPDATE payslip_links SET used_at = ? WHERE token_hash = ?', clock.now(), sha256(token));
        audit(null, 'open', 'payslip_link', row.payslip_id, { employeeId: row.employee_id });
        return payroll.slipForLink(row.payslip_id);
      });
    },
  };
}
