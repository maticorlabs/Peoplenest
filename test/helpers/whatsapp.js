import { createServer } from 'node:http';
import { hmacSha256 } from '../../src/core/crypto.js';

export const NUMBER_ID = '100200300';
const SECRET = 'test-app-secret-only-for-tests';

/** Stands in for graph.facebook.com on this PC. `next` holds answers for the coming requests. */
export async function graphStandIn() {
  const sent = [];
  const next = [];
  const files = new Map();
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    const json = (status, data) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    const path = new URL(request.url, 'http://x').pathname;
    const file = files.get(path.split('/').at(-1));
    if (path.startsWith('/file/')) return response.writeHead(200).end(file);
    if (request.method === 'GET') {
      if (file) return json(200, { url: `${api.url}/file/${path.split('/').at(-1)}`, file_size: file.length });
      return json(200, { display_phone_number: '+49 30 5550100', verified_name: 'Lindenwerk' });
    }
    const answer = next.shift();
    if (answer === 'cut') return request.socket.destroy();
    if (answer) return json(answer.status, { error: { code: answer.code, message: 'refused' } });
    sent.push({ path, token: request.headers.authorization, ...(text ? JSON.parse(text) : {}) });
    return json(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.out${sent.length}` }] });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const api = {
    url: `http://127.0.0.1:${server.address().port}`, sent, next, files,
    texts: () => sent.map((message) => message.text?.body ?? message.template),
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
  return api;
}

export function configure(app, more = {}) {
  app.secrets.set('wa_token', 'token-for-the-stand-in');
  app.secrets.set('wa_app_secret', SECRET);
  app.secrets.set('wa_verify_token', 'verify-me');
  app.settings.set({ public_url: 'https://hr.example.test', wa_phone_number_id: NUMBER_ID, wa_enabled: true, wa_number: '+49 30 5550100', ...more });
}

let counter = 0;
/** A phone that sends signed webhooks like Meta does. */
export function phone(app, { from = '491700000001', user = `U${from}` } = {}) {
  const post = async (value, { secret = SECRET, signature, numberId = NUMBER_ID, field = 'messages' } = {}) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: numberId }, ...value } }] }] });
    const reply = await fetch(`http://127.0.0.1:${app.port}/webhook/whatsapp`, {
      method: 'POST', body, headers: { connection: 'close', 'content-type': 'application/json', 'x-hub-signature-256': signature ?? `sha256=${hmacSha256(secret, body)}` },
    });
    await app.whatsapp.idle();
    return reply.status;
  };
  const message = (content, { id = `wamid.in${++counter}`, at = app.clock.now() } = {}) => ({
    contacts: [{ profile: { name: 'x' }, ...(from ? { wa_id: from } : {}), ...(user ? { user_id: user } : {}) }],
    messages: [{ id, timestamp: String(Math.floor(at / 1000)), ...(from ? { from } : {}), ...(user ? { from_user_id: user } : {}), ...content }],
  });
  return {
    post,
    message,
    text: (body, options = {}) => post(message({ type: 'text', text: { body } }, options), options),
    image: (id, caption) => post(message({ type: 'image', image: { id, mime_type: 'image/jpeg', caption } })),
    status: (id, status, code) => post({ statuses: [{ id, status, timestamp: '1', ...(code ? { errors: [{ code }] } : {}) }] }),
  };
}

/** Links a phone the way a person does it. */
export async function linkPhone(app, person, options) {
  const device = phone(app, options);
  const { data } = await person.web.post('/api/profile/whatsapp');
  await device.text(data.command);
  if (!app.db.value("SELECT 1 FROM wa_links WHERE employee_id = ? AND channel = 'whatsapp'", person.id)) throw new Error('the phone was not linked');
  return device;
}
