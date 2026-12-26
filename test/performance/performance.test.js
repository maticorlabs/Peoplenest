import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eachDay, weekday, zonedToUtc } from '../../src/core/dates.js';
import { company } from '../helpers/company.js';

test('with 200 people lists answer within 500 ms and a payroll within 5 s', async (t) => {
  const { app, admin } = await company({ now: '2026-04-01T09:00:00Z' });
  t.after(() => app.done());
  const days = eachDay('2026-03-01', '2026-03-31').filter((date) => weekday(date) < 6);
  app.db.tx(() => {
    for (let i = 0; i < 200; i++) {
      const id = app.db.insert('employees', {
        number: `P${i}`, first_name: `First${i}`, last_name: `Last${i}`, employment_type: 'full_time', weekly_minutes: 2400, hire_date: '2024-01-01',
        manager_id: i ? app.db.value('SELECT id FROM employees WHERE number = ?', `P${Math.floor((i - 1) / 8)}`) : null, created_at: 0, updated_at: 0,
      });
      app.db.insert('salaries', { employee_id: id, basis: i % 3 ? 'monthly' : 'hourly', amount: 2_000 + i, valid_from: '2024-01-01', created_at: 0 });
      for (const date of days) app.db.insert('attendance', { employee_id: id, work_date: date, check_in: zonedToUtc(date, '08:00', 'Europe/Berlin'), check_out: zonedToUtc(date, '16:30', 'Europe/Berlin'), source: 'web' });
    }
  });
  const timed = async (name, limit, call) => {
    let best = Infinity;
    for (let i = 0; i < 3 && best > limit; i++) { // other programs on the PC must not decide about the result
      const start = performance.now();
      const reply = await call();
      assert.ok(reply.status < 300, `${name}: ${reply.text.slice(0, 200)}`);
      best = Math.min(best, performance.now() - start);
      if (best > limit && name === 'payroll') await admin.del(`/api/payroll/runs/${reply.data.id}`);
    }
    t.diagnostic(`${name}: ${Math.round(best)} ms`);
    assert.ok(best < limit, `${name} took ${Math.round(best)} ms`);
  };
  await timed('payroll', 5000, () => admin.post('/api/payroll/runs', { month: '2026-03' }));
  for (const path of ['/api/employees', '/api/orgchart', '/api/leave/calendar?month=2026-03', '/api/approvals', '/api/payroll/runs/1', '/api/attendance/today', '/api/users', '/api/reports/headcount']) {
    await timed(path, 500, () => admin.get(path));
  }
  await timed('leave report', 2000, () => admin.get('/api/reports/leave'));
  await timed('attendance report', 3000, () => admin.get('/api/reports/attendance?period=2026-03'));
});
