// Ma vie — fonctionne hors ligne : réseau d'abord, copie en cache si pas d'internet.
const C = 'ma-vie-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(['./hub/', './commun/store.js', './commun/google.js', './manifest.webmanifest', './icons/icon-192.png']).catch(() => {}))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); return r; }).catch(() => caches.match(e.request)));
});
// clic sur une notification : ouvre l'app concernée
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './hub/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(ws => { for (const w of ws) if ('focus' in w) { w.navigate(url); return w.focus(); } return self.clients.openWindow(url); }));
});
