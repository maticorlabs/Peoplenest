import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

export const PHONE = { width: 390, height: 800 };
export const NARROW = { width: 800, height: 900 };
export const WIDE = { width: 1300, height: 900 };

/** Edge of this PC, without a window. Nothing is downloaded. */
export async function browser() {
  const edge = await chromium.launch({ channel: 'msedge' });
  return {
    close: () => edge.close(),
    /** A separate device. `token` signs in; every error in the page fails the test at `calm()`. */
    async device(app, { size = WIDE, scheme = 'light', token = null, ...options } = {}) {
      const base = `http://127.0.0.1:${app.port}`;
      const context = await edge.newContext({ viewport: size, colorScheme: scheme, locale: 'en-GB', serviceWorkers: 'block', ...options });
      context.setDefaultTimeout(15_000);
      if (token) await context.addCookies([{ name: 'peoplenest_session', value: token, url: base }]);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('request', (request) => {
        if (!request.url().startsWith(base) && !request.url().startsWith('blob:')) errors.push(`foreign address ${request.url()}`);
      });
      return {
        page, context, base,
        calm: () => assert.deepEqual(errors.splice(0), []),
        /** Opens a page of the application and waits until it is drawn. */
        open: async (path) => {
          await page.goto(`${base}/#${path}`);
          await page.locator(`main[data-shown="#${path}"]`).waitFor();
        },
        button: (name, exact = true) => page.getByRole('button', { name, exact }),
        dialog: () => page.getByRole('dialog'),
        says: (text) => page.getByText(text).first().waitFor(),
        close: () => context.close(),
      };
    },
  };
}
