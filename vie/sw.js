// Ma vie a déménagé sur /vie-hub/ : cet ancien service worker se retire et vide son cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate('https://mmalaisse.github.io/vie-hub/hub/');
})()));
