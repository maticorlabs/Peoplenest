import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { AppError } from '../core/errors.js';
import { randomToken } from '../core/crypto.js';
import { Reply, Router } from './router.js';
import { loadStatic, sendStatic } from './static.js';
import { sessionRoutes } from './session-routes.js';

export const COOKIE = 'peoplenest_session';
const JSON_LIMIT = 1024 * 1024;
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'cf-connecting-ip', 'via'];

const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob:", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
].join('; ');

const problem = (status, code, message) => new AppError(status, code, message);

function readCookie(request) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return '';
}

/** An upload that is too large is read to its end without keeping it, so that the browser receives the explanation. */
function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const tooLarge = () => problem(413, 'too_large', `The upload is larger than ${Math.floor(limit / 1024 / 1024)} MB.`);
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
      else chunks.length = 0;
      if (size > limit * 5) reject(tooLarge());
    });
    request.on('end', () => (size > limit ? reject(tooLarge()) : resolve(Buffer.concat(chunks))));
    request.on('error', () => reject(problem(400, 'aborted', 'The transfer was interrupted.')));
    request.on('close', () => reject(problem(400, 'aborted', 'The transfer was interrupted.')));
  });
}

function parseJson(request, bytes) {
  // Actions such as checking in need no details and send nothing.
  if (!bytes.length) return {};
  if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
    throw problem(415, 'content_type', 'The request must contain JSON.');
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw problem(400, 'invalid', 'The request contains no valid JSON.');
  }
}

/** The host name can be invented by the sender, the address of the connection cannot. */
export const isThisPc = (address = '') => address === '::1' || /^(::ffff:)?127\./.test(address);

export function createHttpServer(app, { routes = [] } = {}) {
  const { sessions, settings, log } = app;
  const files = loadStatic(fileURLToPath(new URL('../../public', import.meta.url)));
  app.interfaceVersion = files.version;
  const router = new Router();
  for (const register of [sessionRoutes, ...routes]) register(router, app);
  router.get('/healthz', () => {
    app.db.value('SELECT 1');
    return { status: 'ok', instance: app.instance };
  }, { open: true });

  function publicAddress() {
    const text = settings.get('public_url');
    return text ? new URL(text) : null;
  }

  function checkHost(request, address, path) {
    const host = (request.headers.host ?? '').toLowerCase();
    const name = host.replace(/:\d+$/, '');
    const local = LOCAL_NAMES.has(name);
    // The webhook proves itself by its signature; its address is needed before the public address is entered.
    if (!local && host !== address?.host && path !== '/webhook/whatsapp') {
      throw problem(421, 'unknown_host', 'This address is not entered in the company settings as public address.');
    }
    return { host, direct: local && isThisPc(request.socket.remoteAddress) && !PROXY_HEADERS.some((header) => header in request.headers) };
  }

  function checkOrigin(request, host, address) {
    if (request.headers['sec-fetch-site'] === 'cross-site') throw problem(403, 'origin', 'Requests from other pages are refused.');
    const { origin } = request.headers;
    if (!origin) return;
    let from = '';
    try {
      from = new URL(origin).host;
    } catch { /* "null" and the like are refused below */ }
    if (from !== host && from !== address?.host) throw problem(403, 'origin', 'Requests from other pages are refused.');
  }

  async function answer(request, response, url, note) {
    const path = url.pathname;
    const address = publicAddress();
    const secure = address?.protocol === 'https:' && (request.headers.host ?? '').toLowerCase() === address.host;
    response.setHeader('content-security-policy', POLICY);
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('x-frame-options', 'DENY');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('cross-origin-opener-policy', 'same-origin');
    response.setHeader('cross-origin-resource-policy', 'same-origin');
    response.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (secure) response.setHeader('strict-transport-security', 'max-age=31536000');

    const { host, direct } = checkHost(request, address, path);
    const reading = request.method === 'GET' || request.method === 'HEAD';
    if (reading && files.has(path)) {
      note.route = 'static';
      return sendStatic(request, response, files.get(path));
    }

    const { route, params, allowed } = router.find(request.method === 'HEAD' ? 'GET' : request.method, path);
    if (!route) {
      throw allowed ? problem(405, 'method', 'This is not possible here.') : problem(404, 'not_found', 'This page does not exist.');
    }
    note.route = route.pattern;
    const { options } = route;
    if (!reading && !options.foreign) checkOrigin(request, host, address);

    const session = path.startsWith('/api/') ? sessions.find(readCookie(request)) : null;
    if (!options.open && !session) throw problem(401, 'sign_in', 'Please sign in.');
    if (session && !reading && !options.open && !session.checkCsrf(request.headers['x-csrf-token'])) {
      throw problem(403, 'csrf', 'The page is outdated. Please load it again.');
    }

    if (options.allowed && !options.allowed(session.actor)) throw problem(403, 'forbidden', 'Only an administrator can do this.');

    let body = null;
    const kind = options.body ?? (reading ? 'none' : 'json');
    if (kind !== 'none') {
      const bytes = await readBody(request, options.max ?? JSON_LIMIT);
      body = kind === 'json' ? parseJson(request, bytes) : bytes;
    }

    const cookie = (token, seconds) => response.setHeader(
      'set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`,
    );
    const result = await route.handler({
      request, params, body, session, direct, cookie, query: Object.fromEntries(url.searchParams), actor: session?.actor ?? null,
    });
    const reply = result instanceof Reply ? result : new Reply(200, result ?? { ok: true });
    const headers = { 'cache-control': 'no-store', ...reply.headers };
    let content = reply.body;
    if (!Buffer.isBuffer(content) && typeof content !== 'string') {
      headers['content-type'] = 'application/json; charset=utf-8';
      content = JSON.stringify(content);
    }
    headers['content-length'] = Buffer.byteLength(content);
    response.writeHead(reply.status, headers).end(request.method === 'HEAD' ? undefined : content);
    return reply.status;
  }

  const server = createServer(async (request, response) => {
    const started = performance.now();
    const note = { route: 'unknown' };
    let status;
    try {
      let url;
      try {
        url = new URL(request.url, 'http://localhost');
      } catch {
        throw problem(400, 'invalid', 'The address is not valid.');
      }
      status = await answer(request, response, url, note);
    } catch (error) {
      const known = error instanceof AppError;
      const reference = known ? undefined : randomToken(6);
      status = known ? error.status : 500;
      if (!known) log('error', 'request_failed', { reference, route: note.route, error: String(error.stack ?? error) });
      if (response.headersSent) {
        response.destroy();
      } else {
        const content = JSON.stringify({
          error: {
            code: known ? error.code : 'internal',
            message: known ? error.message : `Something went wrong and nothing was saved. Reference: ${reference}`,
            ...(known && error.fields ? { fields: error.fields } : {}),
          },
        });
        const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(content) };
        // An unread upload would otherwise block the connection.
        if (!request.complete) headers.connection = 'close';
        response.writeHead(status, headers).end(content);
      }
    }
    if (note.route !== '/healthz') log('info', 'request', { method: request.method, route: note.route, status, ms: Math.round(performance.now() - started) });
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 120_000;
  return server;
}
