// All communication with the server.
let csrf = '';
export const setCsrf = (value) => { csrf = value ?? ''; };
/** app.js registers what happens when the session has ended or the connection changes. */
export const events = { signedOut: () => {}, offline: () => {}, busy: () => {} };

export class ApiError extends Error {
  constructor(status, { code = 'unknown', message, fields = {} } = {}) {
    super(message ?? 'The server did not answer as expected. Please try again.');
    Object.assign(this, { status, code, fields: fields ?? {} });
  }
}

async function call(method, path, body, { raw = false } = {}) {
  let reply;
  events.busy(1);
  try {
    reply = await fetch(path, {
      method,
      headers: {
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(body === undefined ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    events.offline(true);
    throw new ApiError(0, { code: 'offline', message: 'No connection to the server. Nothing was saved.' });
  } finally {
    events.busy(-1);
  }
  events.offline(false);
  if (reply.status === 204) return null;
  const json = (reply.headers.get('content-type') ?? '').startsWith('application/json');
  const data = json ? await reply.json() : null;
  if (reply.ok) return data;
  const error = new ApiError(reply.status, data?.error);
  if (reply.status === 401 && error.code !== 'sign_in_failed') events.signedOut();
  throw error;
}

export const get = (path) => call('GET', path);
export const post = (path, body = {}) => call('POST', path, body);
/** For actions that need no details. */
export const act = (path) => call('POST', path);
export const patch = (path, body) => call('PATCH', path, body);
export const del = (path) => call('DELETE', path);
export const upload = (path, file) => call('POST', path, file, { raw: true });

export const query = (values) => {
  const text = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== '')).toString();
  return text ? `?${text}` : '';
};
