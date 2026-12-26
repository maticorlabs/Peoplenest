/** Company settings with their values on a fresh installation. */
export const DEFAULTS = {
  company_name: '',
  currency: 'EUR',
  timezone: 'UTC',
  working_days: [1, 2, 3, 4, 5],
  leave_year_start: 1,
  leave_first_year: 2000, // the leave year in which Peoplenest was introduced
  time_first_day: '1900-01-01', // the day on which Peoplenest was introduced
  public_url: '',
  wa_enabled: false,
  wa_notices: true,
  wa_phone_number_id: '',
  wa_number: '',
  wa_api_version: 'v26.0',
  wa_template_name: '',
  wa_template_language: 'en',
  wa_last_webhook_at: 0,
  claude_enabled: false,
  claude_model: 'claude-opus-5-6',
};

export function createSettings({ db }) {
  const get = (key) => {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error(`unknown setting ${key}`);
    const stored = db.value('SELECT value FROM settings WHERE key = ?', key);
    return stored === undefined ? structuredClone(DEFAULTS[key]) : JSON.parse(stored);
  };
  return {
    get,
    all: () => Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, get(key)])),
    set(values) {
      db.tx(() => {
        for (const [key, value] of Object.entries(values)) {
          if (!Object.hasOwn(DEFAULTS, key)) throw new Error(`unknown setting ${key}`);
          db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
        }
      });
    },
  };
}
