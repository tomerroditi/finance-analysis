/*
 * Web Push handlers, imported into the generated service worker
 * (vite.config.ts → workbox.importScripts).
 *
 * The backend pushes `{kind, title, body, tag, url}` when an automatic sync
 * is waiting for a one-time code. Every push shows a notification — browsers
 * revoke a subscription whose pushes show nothing — and tapping it opens (or
 * focuses) the app on the code prompt.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Finance Analysis", {
      body: data.body || "",
      tag: data.tag || "fad",
      renotify: true,
      requireInteraction: data.kind === "otp",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "/",
    self.location.origin,
  );
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const open = windows.find(
        (client) => new URL(client.url).origin === self.location.origin,
      );
      if (open) {
        // An open app moves itself (client-side routing keeps its state);
        // see components/OtpPrompt.tsx.
        await open.focus();
        open.postMessage({
          type: "fad-open",
          url: target.pathname + target.search,
        });
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
