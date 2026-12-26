import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/** All files of the interface are read once; a request can only name one of them. */
export function loadStatic(folder) {
  const files = new Map();
  const walk = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(directory, entry.name), path);
      else if (TYPES[extname(entry.name)]) {
        const content = readFileSync(join(directory, entry.name));
        const text = !entry.name.endsWith('.png');
        files.set(path, {
          content,
          zipped: text ? gzipSync(content) : null,
          type: TYPES[extname(entry.name)],
          etag: `"${createHash('sha256').update(content).digest('base64url').slice(0, 24)}"`,
        });
      }
    }
  };
  walk(folder, '');
  files.set('/', files.get('/index.html'));
  // Changes with every file, so that installed apps fetch a new version.
  const all = createHash('sha256');
  for (const [path, file] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) all.update(path + file.etag);
  files.version = all.digest('base64url').slice(0, 12);
  return files;
}

export function sendStatic(request, response, file) {
  const headers = { 'content-type': file.type, etag: file.etag, 'cache-control': 'no-cache', vary: 'accept-encoding' };
  if (request.headers['if-none-match'] === file.etag) {
    response.writeHead(304, headers).end();
    return 304;
  }
  const zipped = file.zipped && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
  const content = zipped ? file.zipped : file.content;
  if (zipped) headers['content-encoding'] = 'gzip';
  headers['content-length'] = content.length;
  response.writeHead(200, headers).end(request.method === 'HEAD' ? undefined : content);
  return 200;
}
