import { randomToken } from '../core/crypto.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { parse, v } from '../core/validate.js';
import { GraphError } from './graph-api.js';

const SETTINGS = {
  wa_enabled: v.bool(),
  wa_notices: v.bool(),
  wa_phone_number_id: v.text(40, { optional: true, pattern: /^\d+$/, hint: 'Only digits. This is the "Phone number ID" from Meta, not the phone number.' }),
  wa_number: v.text(20, { optional: true, pattern: /^\+?[\d ]{5,20}$/, hint: 'For example +49 30 1234567' }),
  wa_api_version: v.text(8, { pattern: /^v\d{2}\.\d$/, hint: 'For example v26.0' }),
  wa_template_name: v.text(200, { optional: true, pattern: /^[a-z0-9_]+$/, hint: 'Only small letters, digits and _' }),
  wa_template_language: v.text(12, { pattern: /^[a-z]{2,3}(_[A-Za-z]{2,4})?$/, hint: 'For example en or en_US' }),
};
const SECRETS = { wa_token: v.secret(20, 2000, { optional: true }), wa_app_secret: v.secret(16, 200, { optional: true }) };

const REGISTRATION = {
  account_id: v.text(40, { pattern: /^\d+$/, hint: 'Only digits. This is the "WhatsApp Business account ID" from Meta.' }),
  pin: v.text(6, { pattern: /^\d{6}$/, hint: 'Six digits' }),
};

/** The administration page of the WhatsApp connection. Stored tokens are never shown again. */
export function createConnection({ db, settings, secrets, policy, audit, graph, outbox }) {
  const missing = () => [
    ...(settings.get('public_url').startsWith('https:') ? [] : ['public address with https in the company settings']),
    ...(settings.get('wa_phone_number_id') ? [] : ['phone number ID']),
    ...(secrets.state('wa_token') === 'saved' ? [] : ['access token']),
    ...(secrets.state('wa_app_secret') === 'saved' ? [] : ['app secret']),
  ];
  /** Runs a call to Meta for the page; a refusal becomes an explanation. */
  async function ask(work) {
    if (!settings.get('wa_phone_number_id') || secrets.state('wa_token') !== 'saved') throw conflict('Please save the phone number ID and the access token first.');
    try {
      return await work();
    } catch (error) {
      if (error instanceof GraphError) throw new AppError(502, 'whatsapp', error.message);
      throw error;
    }
  }
  return {
    read(actor) {
      policy.requireAdmin(actor);
      if (secrets.state('wa_verify_token') !== 'saved') secrets.set('wa_verify_token', randomToken(24));
      const address = settings.get('public_url');
      return {
        ...Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, settings.get(key)])),
        secrets: Object.fromEntries(Object.keys(SECRETS).map((key) => [key, secrets.state(key)])),
        webhook_url: address.startsWith('https:') ? `${address}/webhook/whatsapp` : null,
        verify_token: secrets.get('wa_verify_token'), missing: missing(), last_webhook_at: settings.get('wa_last_webhook_at') || null,
        linked: db.value("SELECT count(*) FROM wa_links WHERE channel = 'whatsapp'"), outbox: outbox.counts(), problems: outbox.failed(),
      };
    },
    change(actor, input) {
      policy.requireAdmin(actor);
      const values = parse({ ...SETTINGS, ...SECRETS }, input, { partial: true });
      db.tx(() => {
        for (const name of Object.keys(SECRETS)) {
          if (!(name in values)) continue;
          secrets.set(name, values[name]?.trim() ?? null);
          audit(actor, values[name] ? 'save' : 'delete', 'secret', null, { changes: { [name]: ['hidden', 'hidden'] } });
          delete values[name];
        }
        for (const [key, value] of Object.entries(values)) values[key] = value ?? '';
        const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => settings.get(key) !== value).map(([key, value]) => [key, [settings.get(key), value]]));
        settings.set(values);
        if (settings.get('wa_enabled') && missing().length) throw conflict(`Before switching on, please complete: ${missing().join(', ')}.`);
        if (Object.keys(changes).length) audit(actor, 'change', 'whatsapp', null, { changes });
      });
      outbox.kick();
    },
    async test(actor) {
      policy.requireAdmin(actor);
      const result = await ask(() => graph.check());
      if (result.number && !settings.get('wa_number')) settings.set({ wa_number: result.number.slice(0, 20) });
      return result;
    },
    /** For an own number. The PIN is only passed on and never stored. */
    async register(actor, input) {
      policy.requireAdmin(actor);
      const { account_id: accountId, pin } = parse(REGISTRATION, input);
      await ask(async () => {
        await graph.subscribe(accountId);
        await graph.register(pin);
      });
      audit(actor, 'register', 'whatsapp', null);
    },
    retry(actor, id) {
      policy.requireAdmin(actor);
      if (!outbox.retry(id)) throw notFound('This failed message');
    },
  };
}
