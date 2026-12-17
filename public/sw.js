const CACHE_NAME = 'church-pwa-v5';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/css/styles.css',
  '/js/i18n.js',
  '/js/version.js',
  '/js/ethiopianCalendar.js',
  '/js/api.js',
  '/js/notifications.js',
  '/js/app.js',
  '/js/views/authView.js',
  '/js/views/dashboardView.js',
  '/js/views/contributionsView.js',
  '/js/views/chatView.js',
  '/js/views/mediaView.js',
  '/js/views/membersView.js',
  '/icons/app-icon.jpg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept SSE streams, /api/version, or media Range requests
  if (
    url.pathname === '/api/chat/stream' ||
    url.pathname === '/api/notifications/stream' ||
    url.pathname === '/api/version'
  ) {
    return;
  }
  if (request.headers.has('range') || url.pathname.startsWith('/uploads/')) return;

  // Network-first for API & App Shell so updates apply cleanly while still working offline
  event.respondWith(
    fetch(request)
      .then((networkResp) => {
        if (networkResp && networkResp.ok) {
          const isCacheableApi = url.pathname === '/api/announcements' || url.pathname === '/api/media';
          if (!url.pathname.startsWith('/api/') || isCacheableApi) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
        }
        return networkResp;
      })
      .catch(() => caches.match(request))
  );
});
