/** An answer that is not simply "200 with JSON". */
export class Reply {
  constructor(status, body = null, headers = {}) {
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

export const created = (id, more = {}) => new Reply(201, { id, ...more });

const cleanName = (name) => name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120) || 'file';

/** Files are always offered for saving and never shown inside the application's address. */
export function download(name, mime, content) {
  const safe = cleanName(name);
  return new Reply(200, content, {
    'content-type': mime,
    'content-disposition': `attachment; filename="${safe.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safe)}`,
    'content-security-policy': "default-src 'none'; sandbox",
  });
}

/**
 * Options of a route:
 *   open  reachable without signing in
 *   body  'json' (default for changes), 'raw' for files, 'none'
 *   max   largest body in bytes
 *   allowed  check of the person before a very large body is read
 */
export class Router {
  #routes = [];

  add(method, pattern, handler, options = {}) {
    const names = [];
    const source = pattern.replace(/:([a-z_]+)/gi, (_, name) => {
      names.push(name);
      return /(^id$|_id$)/.test(name) ? '([1-9][0-9]{0,14})' : '([^/]+)';
    });
    this.#routes.push({ method, pattern, names, test: new RegExp(`^${source}$`), handler, options });
  }

  get(pattern, handler, options) { this.add('GET', pattern, handler, options); }
  post(pattern, handler, options) { this.add('POST', pattern, handler, options); }
  patch(pattern, handler, options) { this.add('PATCH', pattern, handler, options); }
  delete(pattern, handler, options) { this.add('DELETE', pattern, handler, { body: 'none', ...options }); }

  find(method, path) {
    let allowed = false;
    for (const route of this.#routes) {
      const match = route.test.exec(path);
      if (!match) continue;
      if (route.method !== method) {
        allowed = true;
        continue;
      }
      const params = {};
      for (const [index, name] of route.names.entries()) {
        const text = match[index + 1];
        try {
          params[name] = /(^id$|_id$)/.test(name) ? Number(text) : decodeURIComponent(text);
        } catch {
          return { route: null, allowed: false };
        }
      }
      return { route, params };
    }
    return { route: null, allowed };
  }
}
