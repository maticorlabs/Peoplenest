// Client for the WhatsApp Business Cloud API. Nothing else in the application talks to Meta.
import { safeEqual } from '../core/crypto.js';

export const GRAPH_URL = 'https://graph.facebook.com';
const TIMEOUT = 15_000;
/** Temporary according to the error reference of the Cloud API; everything else would fail again. */
const TEMPORARY = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 131057, 133004]);
const MEDIA_HOST = /(^|\.)(facebook\.com|fbsbx\.com|fbcdn\.net|whatsapp\.net)$/;

export class GraphError extends Error {
  constructor(message, { code = null, temporary = false } = {}) {
    super(message);
    this.code = code;
    this.temporary = temporary;
  }
}

/** What an administrator can do about the most frequent refusals. */
const ADVICE = {
  190: 'The access token is not valid any more. Please enter a new permanent token.',
  10: 'The token has no permission to send messages.',
  200: 'The token has no permission to send messages.',
  131005: 'The token has no permission to send messages.',
  131026: 'This phone cannot receive the message.',
  131030: 'With a test number, recipients must first be added to the allowed list at Meta.',
  131042: 'There is a problem with the payment method at Meta.',
  131047: 'More than 24 hours have passed since the last message of this person.',
  100: 'WhatsApp does not accept these details. Please compare the numbers with the page of Meta.',
  133005: 'The PIN is not correct. Please enter the present PIN of the two-step verification of this number.',
  133016: 'The number was registered too often. Please wait 72 hours.',
  132000: 'The number of variables in the template does not match. It needs exactly one.',
  132001: 'The template does not exist in this language or is not approved.',
};

export function createGraphApi({ settings, secrets, graphUrl = GRAPH_URL }) {
  const base = () => `${graphUrl}/${settings.get('wa_api_version')}`;

  async function call(url, options = {}) {
    const token = secrets.get('wa_token');
    if (!token) throw new GraphError('No access token is entered.');
    try {
      return await fetch(url, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT), headers: { authorization: `Bearer ${token}`, ...options.headers },
      });
    } catch (error) {
      throw new GraphError(error.name === 'TimeoutError' ? 'WhatsApp did not answer in time.' : 'WhatsApp cannot be reached.', { temporary: true });
    }
  }
  async function json(url, options) {
    const reply = await call(url, options);
    let data = null;
    try {
      data = await reply.json();
    } catch { /* handled below */ }
    if (reply.ok && data) return data;
    const code = Number(data?.error?.code) || null;
    const temporary = reply.status === 429 || reply.status >= 500 || TEMPORARY.has(code);
    throw new GraphError(ADVICE[code] ?? `WhatsApp refused the request${code ? ` (error ${code})` : ` (status ${reply.status})`}.`, { code, temporary });
  }

  const numberId = () => settings.get('wa_phone_number_id');
  const recipient = ({ wa_user_id: userId, phone }) => (phone ? { to: phone } : { recipient: userId });

  return {
    ready: () => settings.get('wa_enabled') && Boolean(numberId()) && secrets.state('wa_token') === 'saved',

    /** Returns the id under which Meta reports the delivery. `template` replaces the free text outside of 24 hours. */
    async send(to, body, { template = null } = {}) {
      const content = template
        ? {
          type: 'template',
          // A variable must not contain line breaks or long gaps.
          template: {
            name: template.name, language: { code: template.language },
            components: [{ type: 'body', parameters: [{ type: 'text', text: body.replace(/\s+/g, ' ').trim().slice(0, 900) }] }],
          },
        }
        : { type: 'text', text: { preview_url: false, body } };
      const data = await json(`${base()}/${numberId()}/messages`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...recipient(to), ...content }),
      });
      const id = data.messages?.[0]?.id;
      if (typeof id !== 'string') throw new GraphError('WhatsApp answered without a message number.');
      return id;
    },

    /** Reads the own number; proves that number id and token belong together. */
    async check() {
      const data = await json(`${base()}/${numberId()}?fields=display_phone_number,verified_name`);
      return { number: String(data.display_phone_number ?? ''), name: String(data.verified_name ?? '') };
    },

    /** Meta delivers messages of an account only to apps that subscribed to it. */
    subscribe: (accountId) => json(`${base()}/${accountId}/subscribed_apps`, { method: 'POST' }),
    /** Needed once for an own number; the PIN becomes its two-step verification or has to be the present one. */
    register: (pin) => json(`${base()}/${numberId()}/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', pin }),
    }),

    async media(id, limit) {
      if (!/^\d{1,40}$/.test(id)) throw new GraphError('The file number is not valid.');
      const { url, file_size: size } = await json(`${base()}/${id}?phone_number_id=${numberId()}`);
      const address = new URL(url);
      const own = address.origin === new URL(graphUrl).origin;
      // The token must never be sent to another company.
      if (!own && (address.protocol !== 'https:' || !MEDIA_HOST.test(address.hostname))) throw new GraphError('The file is stored at an unexpected address.');
      if (Number(size) > limit) throw new GraphError('The file is too large.');
      const reply = await call(address);
      if (!reply.ok) throw new GraphError('The file could not be fetched.', { temporary: reply.status >= 500 });
      const chunks = [];
      let received = 0;
      for await (const chunk of reply.body) {
        received += chunk.length;
        if (received > limit) throw new GraphError('The file is too large.');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
  };
}

export const sameSignature = (expected, given) => typeof given === 'string' && safeEqual(`sha256=${expected}`, given);
