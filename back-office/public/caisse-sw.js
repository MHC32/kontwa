// The till when the connection is cut. The network always comes first: this only answers when it does not.
// Sales are not kept here but by the page itself (src/till/offline.ts), which knows what may be sold without the server.
importScripts('/push-sw.js') // the notifications, the same as in the back-office
const SHELL = 'kontwa-till-shell'
const DATA = 'kontwa-till-data' // emptied by the page when the device changes shop
const KEPT = /^\/api\/(products|categories|payment-methods|discounts|modifiers|settings\/receipt|shifts\/current|restaurant|me|images\/[\w-]+)$/
const PATIENCE = 6000 // a network that hangs is worth no more than none

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

/** Whether the answer may be given again. A search is not kept: the page searches the whole shelf itself. */
function cacheOf(request, url) {
  if (request.method !== 'GET' || url.origin !== self.location.origin) return null
  if (KEPT.test(url.pathname)) return url.search === '' || url.search === '?limit=5000' ? DATA : null
  return url.pathname === '/caisse/' || /^\/(assets\/|caisse|favicon)/.test(url.pathname) ? SHELL : null
}

// Not an abort signal: the browser refuses one on the opening of a page.
const tooLong = () => new Promise((_, reject) => setTimeout(reject, PATIENCE, new Error('timeout')))

async function answer(request, name) {
  const cache = await caches.open(name)
  // Built files carry their content in their name: the kept copy can never be an old one.
  const kept = await cache.match(request, { ignoreVary: true })
  if (kept && new URL(request.url).pathname.startsWith('/assets/')) return kept
  try {
    const fresh = await (kept ? Promise.race([fetch(request), tooLong()]) : fetch(request))
    if (fresh.ok) await cache.put(request, fresh.clone())
    return fresh.status >= 500 && kept ? kept : fresh
  } catch (error) {
    if (kept) return kept
    throw error
  }
}

self.addEventListener('fetch', (event) => {
  const name = cacheOf(event.request, new URL(event.request.url))
  if (name) event.respondWith(answer(event.request, name))
})
