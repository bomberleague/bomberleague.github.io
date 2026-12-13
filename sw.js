// Service worker Bomber League: funzionamento offline di base + notifiche push
const CACHE = 'bl-v4';
const ASSETS = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/store.js', 'js/stats.js', 'js/config.js',
  'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo.png', 'js/notify.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Rete prima, cache se offline (così gli aggiornamenti arrivano subito)
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 'no-cache': chiede sempre al sito se il file è cambiato, così gli aggiornamenti si vedono subito
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { notification: { body: e.data && e.data.text() } }; }
  const n = d.notification || d;
  e.waitUntil(self.registration.showNotification(n.title || 'Bomber League', {
    body: n.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png',
    data: { url: (d.data && d.data.url) || n.click_action || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => {
    for (const c of cs) if ('focus' in c) { c.navigate(e.notification.data.url); return c.focus(); }
    return self.clients.openWindow(e.notification.data.url);
  }));
});
