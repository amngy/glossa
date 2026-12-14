// Lets the installed player open without a network connection. Network first, so a new build
// is picked up as soon as it's served; the cached copy is only used when the server can't be reached.
// Only the player's own files are cached: videos are opened from the device, never fetched.
const CACHE = 'glossa-player';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin || request.headers.has('range')) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
        }
        return response;
      })
      .catch(async () => {
        const cached = (await caches.match(request)) ?? (request.mode === 'navigate' ? await caches.match('./') : undefined);
        return cached ?? Response.error();
      }),
  );
});
