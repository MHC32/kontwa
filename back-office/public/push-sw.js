// Shows what the server sends when no page is open. The till's own worker loads this file too (caisse-sw.js).
self.addEventListener('push', (event) => {
  const { notification } = event.data?.json() ?? {}
  if (!notification) return
  event.waitUntil(
    self.registration.showNotification(notification.title, { body: notification.body, icon: '/caisse-192.png', badge: '/caisse-192.png' }),
  )
})

// Back to the page already open, rather than one more tab.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((pages) => {
      const page = pages.find((p) => p.url.startsWith(self.registration.scope))
      return page ? page.focus() : self.clients.openWindow(self.registration.scope)
    }),
  )
})
