self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim())
})

// Mandatory iOS PWA constraint: every push event displays a visible notification.
self.addEventListener("push", event => {
  let payload = {
    title: "Outflow Reminder",
    body: "You have a financial update ready to review.",
    url: "/",
    tag: "outflow-general",
  }

  if (event.data) {
    try {
      const parsed = event.data.json()
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : "/",
        tag: parsed.tag || payload.tag,
      }
    } catch {
      payload.body = event.data.text() || payload.body
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: payload.url },
    })
  )
})

self.addEventListener("notificationclick", event => {
  event.notification.close()
  const targetPath = event.notification.data?.url || "/"

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(windowClients => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.navigate(targetPath)
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetPath)
      }
    })
  )
})

self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate") return
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>outflow — Offline</title><style>body{margin:0;background:#090E13;color:#F8FAFC;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:1.5rem;text-align:center}a{display:inline-block;margin-top:1rem;background:#10B981;color:#022C22;padding:.6rem 1.1rem;border-radius:.5rem;font-weight:600;text-decoration:none}</style></head><body><main><h1>You are offline</h1><p>An active internet connection is required to keep your financial ledger in sync. Reconnect to view or record transactions safely.</p><a href="/">Retry Connection</a></main></body></html>',
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          }
        )
    )
  )
})
