// Lets the dashboard install as a phone app. Pages load fresh from the server when online;
// the saved copy is only used when there is no connection. Live data (/api) is never saved.
const CACHE = 'trend-alerts-v4';
const SHELL = ['/', '/ai', '/journal.js', '/price-alerts.js', '/push.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('/'))));
});

// Push alerts ([2/2], Look now, price alerts): shown even when the app is closed.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { title: 'Trend alert', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Trend alert', {
    body: m.body || '',
    tag: m.tag || undefined,
    renotify: !!m.tag,                 // ring again when a newer alert replaces an older one
    requireInteraction: true,          // stays on screen until you tap or dismiss it
    vibrate: [600, 200, 600, 200, 900],
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: m.url || '/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    if (new URL(url).origin === self.location.origin) {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const w = wins.find(c => new URL(c.url).origin === self.location.origin);
      if (w) { await w.focus(); return w.navigate(url); }
    }
    return self.clients.openWindow(url);
  })());
});
