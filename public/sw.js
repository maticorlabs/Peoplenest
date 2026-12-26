// Keeps only the interface for moments without a connection. Data of people, that is everything
// below /api, payslip links and downloads, is never stored on the device.
const CACHE = 'peoplenest-interface-1';
const isInterface = (path) => path === '/' || path === '/manifest.webmanifest' || /^\/(js|css|icons)\/[\w./-]+$/.test(path);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const address = new URL(request.url);
  if (request.method !== 'GET' || address.origin !== location.origin || !isInterface(address.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const reply = await fetch(request);
      if (reply.ok) await cache.put(address.pathname, reply.clone());
      return reply;
    } catch (error) {
      const stored = await cache.match(address.pathname);
      if (stored) return stored;
      throw error;
    }
  })());
});
