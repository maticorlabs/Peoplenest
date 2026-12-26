import { forbidden, notFound } from './errors.js';
import { localDate } from './dates.js';

export const isStaff = (actor) => actor.role === 'hr' || actor.role === 'admin';

/**
 * The only place that decides who may see or do something concerning another person.
 * Rights of managers follow the reporting line at the moment of the request.
 */
export function createPolicy({ db, clock, settings }) {
  const today = () => localDate(clock.now(), settings.get('timezone'));

  /** Everybody above a person, nearest first. The depth limit protects against damaged data. */
  const superiors = (employeeId) => db.all(
    `WITH RECURSIVE line(id, depth) AS (
       SELECT manager_id, 1 FROM employees WHERE id = ? AND manager_id IS NOT NULL
       UNION SELECT e.manager_id, line.depth + 1 FROM employees e JOIN line ON e.id = line.id
       WHERE e.manager_id IS NOT NULL AND line.depth < 50)
     SELECT id FROM line ORDER BY depth`, employeeId,
  ).map((row) => row.id);

  /** Direct and indirect reports. */
  const teamOf = (employeeId) => db.all(
    `WITH RECURSIVE team(id, depth) AS (
       SELECT id, 1 FROM employees WHERE manager_id = ?
       UNION SELECT e.id, team.depth + 1 FROM employees e JOIN team ON e.manager_id = team.id WHERE team.depth < 50)
     SELECT DISTINCT id FROM team WHERE id <> ?`, employeeId, employeeId,
  ).map((row) => row.id);

  const isAbove = (superiorId, employeeId) => superiorId !== employeeId && superiors(employeeId).includes(superiorId);

  /** People of the demo data. In the simulator they act among themselves only. */
  const isDemo = (employeeId) => db.value("SELECT 1 FROM demo_records WHERE table_name = 'employees' AND record_id = ?", employeeId) === 1;
  const outside = (actor, employeeId) => actor.demoOnly === true && !isDemo(employeeId);

  function level(actor, employeeId) {
    if (outside(actor, employeeId)) return 'none';
    if (isStaff(actor)) return db.value('SELECT 1 FROM employees WHERE id = ?', employeeId) ? 'full' : 'none';
    if (actor.employeeId === employeeId) return 'self';
    return isAbove(actor.employeeId, employeeId) ? 'team' : 'none';
  }

  const ACTIVE_ACCOUNT = `u.active = 1 AND u.password_hash IS NOT NULL AND e.hire_date <= $1 AND (e.last_day IS NULL OR e.last_day >= $1)`
    .replaceAll('$1', '?');

  /** People who can use the application today, from a list of employees. */
  const withAccess = (ids) => {
    const day = today();
    return ids.filter((id) => db.value(
      `SELECT 1 FROM users u JOIN employees e ON e.id = u.employee_id WHERE e.id = ? AND ${ACTIVE_ACCOUNT}`, id, day, day,
    ));
  };
  const staffIds = () => {
    const day = today();
    return db.all(
      `SELECT e.id FROM users u JOIN employees e ON e.id = u.employee_id WHERE u.role IN ('hr','admin') AND ${ACTIVE_ACCOUNT} ORDER BY e.id`, day, day,
    ).map((row) => row.id).filter((id) => !isDemo(id));
  };

  /** Who else could decide on a request of this person. */
  const otherDeciders = (employeeId) => [...new Set([...withAccess(superiors(employeeId)), ...staffIds()])]
    .filter((id) => id !== employeeId && (isDemo(employeeId) || !isDemo(id)));

  return {
    today,
    superiors,
    teamOf,
    isAbove,
    level,
    isDemo,
    staffIds,
    withAccess,

    requireStaff(actor) {
      if (!isStaff(actor)) throw forbidden();
    },
    /** People in HR look after the records of others; their own one is kept by colleagues and administrators. */
    isOwnRecordOfHr: (actor, employeeId) => actor.role === 'hr' && actor.employeeId === employeeId,
    requireAdmin(actor) {
      if (actor.role !== 'admin') throw forbidden('Only an administrator can do this.');
    },
    /** Returns the level or answers as if the person did not exist. */
    requireLevel(actor, employeeId, ...accepted) {
      const found = level(actor, employeeId);
      if (!accepted.includes(found)) throw notFound('This person');
      return found;
    },

    /**
     * Nobody decides on their own request. Only an administrator without anybody
     * else who could decide may do so; the caller notes this in the audit log.
     */
    canDecide(actor, employeeId) {
      if (outside(actor, employeeId)) return false;
      if (actor.employeeId !== employeeId) return isStaff(actor) || isAbove(actor.employeeId, employeeId);
      return actor.role === 'admin' && otherDeciders(employeeId).length === 0;
    },

    /** Employees whose requests this person may decide; null means everybody. */
    decidesFor(actor) {
      if (!isStaff(actor)) return teamOf(actor.employeeId);
      return actor.demoOnly ? db.all("SELECT record_id FROM demo_records WHERE table_name = 'employees'").map((row) => row.record_id) : null;
    },

    /** Who is asked: the nearest superior with access, otherwise HR and administrators. */
    askedPeople(employeeId) {
      // A demo person never answers, so requests of real people go to somebody real.
      const nearest = withAccess(superiors(employeeId)).find((id) => isDemo(employeeId) || !isDemo(id));
      if (nearest) return [nearest];
      const staff = staffIds().filter((id) => id !== employeeId);
      return staff.length ? staff : staffIds();
    },
  };
}
