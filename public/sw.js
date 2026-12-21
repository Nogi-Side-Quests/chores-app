// Service worker: makes the app installable, keeps the shell cached for flaky Wi-Fi,
// and shows Web Push notifications. API calls always go to the network (never stale points).
const CACHE = 'house-v3';
const SHELL = ['/app/', '/app/app.js', '/app/app.css', '/shared/ui.js', '/shared/api.js', '/shared/theme.css', '/manifest.webmanifest', '/icons/icon-192.png', '/vendor/phosphor/fill.css', '/vendor/phosphor/Phosphor-Fill.woff2', '/vendor/rubik/rubik.css', '/art/room.jpg', '/art/pirur-calm.png', '/art/pirur-feral.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/admin')) return;
  // Network first, cache as fallback, so updates show up right away.
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request)));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'הבית', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'הבית', { body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', dir: 'rtl', lang: 'he', data: { url: d.url || '/app/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/app/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const c of list) if (c.url.includes('/app/')) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
