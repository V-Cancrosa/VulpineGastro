// Service worker: najpierw sieć, w razie braku połączenia kopia z pamięci podręcznej.
// Dzięki temu po aktualizacji aplikacji stanowiska od razu dostają nową wersję,
// a offline nadal działają na ostatniej pobranej.
const CACHE_NAME = 'vulpine-pizza-shell-v18';
const APP_SHELL = [
  '/', '/index.html', '/style.css', '/app.js', '/format.js', '/sheet-model.js', '/sheet-ui.js', '/sheet-grid.js', '/print-payroll.js', '/day-card.js', '/day-card-model.js', '/accounts-ui.js', '/drivers-ui.js', '/vendor/qrcode.js',
  '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith('vulpine-pizza-shell-') && key !== CACHE_NAME)
        .map((key) => caches.delete(key)),
    )),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;
  if (requestUrl.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached
        || (event.request.mode === 'navigate' ? caches.match('/index.html') : Response.error()))),
  );
});
