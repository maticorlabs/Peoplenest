// For administrators who have forgotten their password: prints a link that sets a new one.
// Whoever can run this on the PC can read the data folder anyway.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { answers, folder, port, readRunning } from './config.js';

if (!existsSync(join(folder, 'peoplenest.db'))) {
  console.error('There are no data yet. Start Peoplenest with start.cmd and create the first administrator.');
  process.exit(1);
}
const note = readRunning();
const running = await answers(note);
const app = createApp({ folder, masterKey: process.env.PEOPLENEST_KEY, log: () => {} });
const admins = app.db.all(
  "SELECT u.id, u.employee_id, u.login FROM users u WHERE u.role = 'admin' AND u.employee_id NOT IN (SELECT record_id FROM demo_records WHERE table_name = 'employees') ORDER BY u.id",
);
const wanted = process.argv[2];
const user = wanted ? admins.find((row) => row.login.toLowerCase() === wanted.toLowerCase()) : admins[0];
if (!user) {
  console.error(`There is no administrator with this sign-in name. Known: ${admins.map((row) => row.login).join(', ')}`);
  process.exitCode = 1;
} else {
  app.db.run('UPDATE users SET active = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
  const { token } = app.accounts.createLink({ userId: null, employeeId: null, role: 'admin', name: 'This PC', channel: 'system' }, user.employee_id, {});
  if (!running) console.log('Please start Peoplenest with start.cmd first.');
  console.log(`Open this link within 7 days to set a new password for "${user.login}":`);
  console.log(`http://localhost:${running ? note.port : port}/#/invitation/${token}`);
}
await app.close();
