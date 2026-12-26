import { changesBetween } from '../core/audit.js';
import { isZone } from '../core/dates.js';
import { conflict, invalidField } from '../core/errors.js';
import { isCurrency } from '../core/money.js';
import { parse, v } from '../core/validate.js';

const LOCAL = /^(localhost|127\.0\.0\.1)$/;

/** Only scheme and host, for example https://hr.example.com */
export function cleanPublicUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw invalidField('public_url', 'Please enter an address such as https://hr.example.com');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname))) {
    throw invalidField('public_url', 'The public address must begin with https://');
  }
  if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw invalidField('public_url', 'Please enter only the address without a path.');
  }
  return url.origin;
}

const SCHEMA = {
  company_name: v.text(120),
  currency: v.text(3),
  timezone: v.text(60),
  working_days: v.list(v.int(1, 7), 7),
  leave_year_start: v.int(1, 12),
  public_url: v.text(200, { optional: true }),
};

/** Company settings as administrators see and change them. */
export function createCompany({ db, settings, policy, audit, hooks }) {
  const used = (...tables) => tables.some((table) => db.value(`SELECT 1 FROM ${table} LIMIT 1`));
  return {
    read(actor) {
      policy.requireAdmin(actor);
      return Object.fromEntries(Object.keys(SCHEMA).map((key) => [key, settings.get(key)]));
    },
    change(actor, input) {
      policy.requireAdmin(actor);
      const data = parse(SCHEMA, input, { partial: true });
      if ('public_url' in data) data.public_url = data.public_url ? cleanPublicUrl(data.public_url) : '';
      if (data.timezone && !isZone(data.timezone)) throw invalidField('timezone', 'This time zone is not known.');
      if (data.currency && !isCurrency(data.currency)) throw invalidField('currency', 'Please use a currency code such as EUR, USD or INR.');
      if (data.working_days) {
        data.working_days = [...new Set(data.working_days)].sort();
        if (!data.working_days.length) throw invalidField('working_days', 'Please choose at least one day.');
      }
      return db.tx(() => {
        const before = settings.all();
        if (data.currency && data.currency !== before.currency && used('salaries', 'expenses', 'pay_components', 'payslips')) {
          throw conflict('The currency cannot be changed any more, because amounts have already been saved.');
        }
        if (data.leave_year_start && data.leave_year_start !== before.leave_year_start && used('leave_requests', 'leave_adjustments')) {
          throw conflict('The start of the leave year cannot be changed any more, because leave has already been booked.');
        }
        settings.set(data);
        const flat = (values) => ({ ...values, working_days: values.working_days?.join(',') });
        const changes = changesBetween(flat(before), flat(data), Object.keys(data));
        if (Object.keys(changes).length) audit(actor, 'change', 'settings', null, { changes });
        for (const hook of hooks.settingsChanged) hook(actor, before, settings.all());
      });
    },
  };
}
