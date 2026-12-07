// Підключається до згенерованого service worker (workbox importScripts).
self.addEventListener('push', (event) => {
  let msg = { title: 'Світло', body: '', url: './?open=now', tag: 'lightwatch' };
  try {
    if (event.data) msg = { ...msg, ...event.data.json() };
  } catch {
    if (event.data) msg.body = event.data.text();
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(msg.title, {
        body: msg.body,
        tag: msg.tag,
        icon: 'icon-192.png',
        badge: 'icon-192.png',
        data: { url: msg.url }
      }),
      // відкрита апка одразу перечитає графік
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => wins.forEach((w) => w.postMessage({ type: 'push' })))
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || './', self.registration.scope).href;
  const open = new URL(url).searchParams.get('open');
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((w) => w.url.startsWith(self.registration.scope));
      if (win) {
        await win.focus();
        if (open) win.postMessage({ type: 'open', tab: open });
        return;
      }
      await self.clients.openWindow(url);
    })()
  );
});
