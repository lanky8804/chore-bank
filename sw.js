// sw-version 7
// Shows push notifications sent by the Cloud Functions, and opens the app when one is tapped.
// (No Firebase library needed here: the functions send plain data messages.)
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let d = {};
  try { const p = event.data && event.data.json(); d = (p && (p.data || p)) || {}; } catch (e) { /* ignore */ }
  // iOS requires every push to show something, so always show a notification.
  event.waitUntil(self.registration.showNotification(d.title || "Chore Bank", {
    body: d.body || "",
    tag: d.tag || "chore-bank",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    data: { url: d.url || self.registration.scope }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
