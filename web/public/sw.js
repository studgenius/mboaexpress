// Service worker: makes the app installable and keeps the shell usable on
// weak connections. Only same-origin static files are cached. API calls
// (Supabase, Google) are never cached, so no personal data is stored here.
const VERSION = 'mboaexpress-v3';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Pages: network first (keeping the latest copy of the app shell), and the
  // saved shell when offline, so the app still opens during a power cut.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && url.pathname === '/' && !url.search) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/').then((hit) => hit || new Response('<!doctype html><meta charset="utf-8"><title>MboaExpress</title><body style="font-family:sans-serif;padding:24px"><h1>No connection</h1><p>Open MboaExpress again when the network returns. Emergency: police 117, gendarmerie 113, fire 118. Book without internet by USSD or SMS.</p></body>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))),
    );
    return;
  }

  // Hashed build assets and Awa's recordings never change: cache first.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/voice/')) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            // A missing file answers with the app's page: not kept.
            if (response.ok && !(response.headers.get('content-type') || '').includes('text/html')) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});

// Phone notifications (new deliveries for couriers, orders without a courier for the team).
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  event.waitUntil(self.registration.showNotification(data.title || 'MboaExpress', {
    body: data.body || '', tag: data.tag || undefined, renotify: Boolean(data.tag), icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    vibrate: [300, 120, 300], data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only pages of this site.
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  const target = url.origin === self.location.origin ? url : new URL('/', self.location.origin);
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => 'focus' in c);
    if (open) { open.postMessage({ open: target.searchParams.get('open') }); return open.focus(); }
    return self.clients.openWindow(target.href);
  }));
});
