import type { Store } from '../auth/session'

const KEY = 'kontwa-store'
export type KnownStore = Pick<Store, 'name' | 'address' | 'logoId'>

/** What the login screen of this device greets with. Nothing here opens the store: only its sign above the door. */
export function rememberStore({ name, address, logoId }: KnownStore) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ name, address, logoId }))
  } catch {
    // Storage refused (private window): the login screen simply shows Kontwa.
  }
}

export function knownStore(): KnownStore | null {
  try {
    const store = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return typeof store?.name === 'string' ? { name: store.name, address: store.address ?? null, logoId: store.logoId ?? null } : null
  } catch {
    return null
  }
}
