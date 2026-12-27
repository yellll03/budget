// Shows reminders, even while Montra is closed. The browser runs this file on its own.

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data.json().data ?? {}; } catch { /* not one of ours: the plain text below is shown */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Montra', {
    body: data.body || 'You have a reminder.', icon: '/icon-192.png', tag: 'montra-reminder', data: { link: data.link },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only ever opens a page inside Montra.
  const link = new URL(event.notification.data?.link || '/', self.location.origin);
  const page = link.origin === self.location.origin ? link.href : self.location.origin;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(page);
    await open.focus();
    return open.navigate(page).catch(() => {}); // a page this worker doesn't control can only be focused
  })());
});
