// m-taxi haydovchi: Web Push bildirishnomalari (sayt yopiq bo'lsa ham)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'm-taxi', body: e.data && e.data.text() }; }
  const urgent = d.kind === 'order' || d.kind === 'queue';
  e.waitUntil(self.registration.showNotification(d.title || 'm-taxi', {
    body: d.body || '',
    tag: d.tag || 'mtaxi',
    renotify: true,
    requireInteraction: urgent,
    vibrate: urgent ? [400, 150, 400, 150, 400, 150, 600] : [200, 100, 200],
    icon: '/assets/img/icon-192.png',
    badge: '/assets/img/icon-192.png',
    data: { url: d.url || '/driver/' },
    timestamp: Date.now()
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/driver/', self.location.origin).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.includes('/driver')) { try { await c.focus(); c.postMessage({ type: 'push-open' }); return; } catch {} }
    }
    await self.clients.openWindow(url);
  })());
});
