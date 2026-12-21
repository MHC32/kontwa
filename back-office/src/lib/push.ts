import { api } from './api'

// The notifications of the shop, on this browser even when Kontwa is closed. Firebase is only loaded for those who asked:
// the till must stay light, and work without a network.

const env = import.meta.env
const TOKEN = 'kontwa-push' // this browser's token, once someone asked

/** Whether this browser can: a Firebase project at build time, and a browser that knows push. */
export const canPush = () => Boolean(env.VITE_FIREBASE_API_KEY) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const pushIsOn = () => canPush() && Notification.permission === 'granted' && localStorage.getItem(TOKEN) !== null

async function browserToken(): Promise<string> {
  const till = location.pathname.startsWith('/caisse/')
  // The till already has a worker once built, and a page can only have one.
  const worker = till && import.meta.env.PROD ? '/caisse-sw.js' : '/push-sw.js'
  const serviceWorkerRegistration = await navigator.serviceWorker.register(worker, { scope: till ? '/caisse/' : '/' })
  const [{ initializeApp, getApps }, { getMessaging, getToken }] = await Promise.all([import('firebase/app'), import('firebase/messaging')])
  const app =
    getApps()[0] ??
    initializeApp({
      apiKey: env.VITE_FIREBASE_API_KEY,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      messagingSenderId: env.VITE_FIREBASE_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    })
  // Subscribing needs an active worker, not one being installed.
  await waitActive(serviceWorkerRegistration)
  return getToken(getMessaging(app), { serviceWorkerRegistration })
}

const waitActive = (registration: ServiceWorkerRegistration) =>
  new Promise<void>((resolve) => {
    const worker = registration.installing ?? registration.waiting
    if (registration.active || !worker) return resolve()
    worker.addEventListener('statechange', () => worker.state === 'activated' && resolve())
  })

/** From a click only: browsers refuse a question nobody asked for. */
export async function turnPushOn(): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Le navigateur bloque les notifications de ce site. Autorisez-les dans ses réglages, puis réessayez.')
  }
  const token = await browserToken()
  await api('/push-tokens', { method: 'PUT', body: { token } })
  localStorage.setItem(TOKEN, token)
}

/** At each opening: the token may have changed, and so may the person. The bell works without it, so a failure stays silent. */
export function refreshPush(): void {
  if (pushIsOn()) turnPushOn().catch(() => {})
}

/** This browser stays silent until the next person opens it. `forever` also takes the choice back. */
export async function silencePush(forever = false): Promise<void> {
  const token = canPush() ? localStorage.getItem(TOKEN) : null
  if (!token) return
  if (forever) localStorage.removeItem(TOKEN)
  await api('/push-tokens/forget', { method: 'POST', body: { token } }).catch(() => {})
}
