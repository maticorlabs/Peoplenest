import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createAudit } from './core/audit.js';
import { writeCopy } from './core/backup-file.js';
import { systemClock } from './core/clock.js';
import { loadMasterKey, randomToken, SCRYPT } from './core/crypto.js';
import { openDatabase } from './core/db.js';
import { createPolicy } from './core/policy.js';
import { createAccounts } from './domain/accounts.js';
import { createAuditView } from './domain/audit-view.js';
import { createCompany } from './domain/company.js';
import { createDocuments } from './domain/documents.js';
import { createNamedList, createPeople } from './domain/people.js';
import { createPeopleCsv } from './domain/people-csv.js';
import { createSecrets } from './domain/secrets.js';
import { createSessions } from './domain/sessions.js';
import { createSettings } from './domain/settings.js';
import { accountRoutes } from './http/account-routes.js';
import { peopleRoutes } from './http/people-routes.js';
import { createNotifications } from './domain/notifications.js';
import { createRecruitment } from './domain/recruitment.js';
import { createTasks } from './domain/tasks.js';
import { joiningRoutes } from './http/joining-routes.js';
import { createApprovals } from './domain/approvals.js';
import { createAttendance } from './domain/attendance.js';
import { createLeave } from './domain/leave.js';
import { createLocks } from './domain/locks.js';
import { timeRoutes } from './http/time-routes.js';
import { createExpenses } from './domain/expenses.js';
import { createPayroll } from './domain/payroll.js';
import { moneyRoutes } from './http/money-routes.js';
import { createAnnouncements, createTickets } from './domain/announcements.js';
import { createDevelopment } from './domain/development.js';
import { createReports } from './domain/reports.js';
import { teamRoutes } from './http/team-routes.js';
import { createWhatsApp } from './whatsapp/index.js';
import { whatsappRoutes } from './http/whatsapp-routes.js';
import { backupName, createBackups } from './domain/backups.js';
import { createDemo } from './domain/demo.js';
import { createMaintenance } from './domain/maintenance.js';
import { operationRoutes } from './http/operation-routes.js';
import { createPayslipLinks } from './domain/payslip-links.js';
import { assistantRoutes } from './http/assistant-routes.js';
import { publicPages } from './http/public-pages.js';
import { createHttpServer } from './http/server.js';

export function jsonLog(level, event, details = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...details })}\n`);
}

/**
 * Builds the application. Tests pass their own clock, log and cheap password parameters.
 * `folder` is the data folder and is created when missing.
 */
export function createApp({ folder, masterKey, clock = systemClock, log = jsonLog, scrypt = SCRYPT, graphUrl, claudeUrl }) {
  mkdirSync(folder, { recursive: true });
  const app = { folder, clock, log, scrypt, graphUrl, claudeUrl, instance: randomToken(9), key: loadMasterKey(folder, masterKey) };
  app.db = openDatabase(join(folder, 'peoplenest.db'), (version, handle) => {
    log('info', 'schema_upgrade', { from: version });
    mkdirSync(join(folder, 'backups'), { recursive: true });
    writeCopy(handle, join(folder, 'backups', backupName(join(folder, 'backups'), clock.now(), 'UTC', 'before-update')));
  });
  app.settings = createSettings(app);
  app.audit = createAudit(app);
  app.sessions = createSessions(app);
  app.policy = createPolicy(app);
  app.secrets = createSecrets(app);
  // Services register here what has to follow from an event in another area.
  app.hooks = { companyCreated: [], settingsChanged: [], employeeCreated: [], employeeChanging: [], employeeChanged: [], noticed: [], accessReset: [] };
  app.notifications = createNotifications(app);
  app.accounts = createAccounts(app);
  app.company = createCompany(app);
  app.auditView = createAuditView(app);
  app.people = createPeople(app);
  app.departments = createNamedList(app, 'departments', 'department', 'department');
  app.positions = createNamedList(app, 'positions', 'position', 'position');
  app.documents = createDocuments(app);
  app.peopleCsv = createPeopleCsv(app);
  app.tasks = createTasks(app);
  app.recruitment = createRecruitment(app);
  app.locks = createLocks(app);
  app.approvals = createApprovals();
  app.leave = createLeave(app);
  app.attendance = createAttendance(app);
  app.payroll = createPayroll(app);
  app.payslipLinks = createPayslipLinks(app);
  app.expenses = createExpenses(app);
  app.announcements = createAnnouncements(app);
  app.tickets = createTickets(app);
  app.development = createDevelopment(app);
  app.reports = createReports(app);
  app.whatsapp = createWhatsApp(app);
  app.backups = createBackups(app);
  app.demo = createDemo(app);
  app.maintenance = createMaintenance(app);
  app.server = createHttpServer(app, { routes: [accountRoutes, peopleRoutes, joiningRoutes, timeRoutes, moneyRoutes, teamRoutes, whatsappRoutes, assistantRoutes, operationRoutes, publicPages] });

  app.listen = (port, host = '127.0.0.1') => new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, host, () => {
      app.server.off('error', reject);
      app.port = app.server.address().port;
      resolve(app.port);
    });
  });
  /** Background work; tests call the parts themselves. */
  let timer = null;
  app.start = () => {
    app.whatsapp.start();
    timer = setInterval(app.maintenance.tick, 10 * 60_000);
    app.maintenance.tick();
  };
  app.backups.pauseWith({ stop: () => app.whatsapp.stop(), resume: () => { if (timer) app.whatsapp.start(); } });
  app.close = async () => {
    clearInterval(timer);
    if (app.server.listening) {
      await new Promise((resolve) => {
        app.server.close(resolve);
        app.server.closeIdleConnections();
        setTimeout(() => app.server.closeAllConnections(), 2000).unref();
      });
    }
    await app.whatsapp.stop();
    app.db.close();
  };
  return app;
}
