import type { Role, Store } from '../auth/session'
import { setBearer } from '../lib/bearer'

/** The shop this device sells for, chosen once by a manager, and the token that proves it. */
export type TillStore = Pick<Store, 'id' | 'name' | 'logoId'> & { device: string }
export type Seller = { id: number; fullName: string; role: Role }
type Session = { token: string; seller: Seller }

const STORE = 'kontwa-till-store'
const SESSION = 'kontwa-till-session'

function read<T>(storage: () => Storage, key: string): T | null {
  try {
    return JSON.parse(storage().getItem(key) ?? 'null')
  } catch {
    return null
  }
}
function write(storage: () => Storage, key: string, value: unknown) {
  try {
    value === null ? storage().removeItem(key) : storage().setItem(key, JSON.stringify(value))
  } catch {
    // Storage refused (private window): it lasts until the page is closed.
  }
}

export function savedStore(): TillStore | null {
  const store = read<TillStore>(() => localStorage, STORE)
  return store?.device ? store : null // installed before devices had a token: once more
}
export const saveStore = (store: TillStore | null) => write(() => localStorage, STORE, store)

/** Survives a refresh, not a closed app: the next person types their own PIN. */
export function savedSeller(): Seller | null {
  const session = read<Session>(() => sessionStorage, SESSION)
  setBearer(session?.token ?? null)
  return session?.seller ?? null
}
export function saveSession(session: Session | null) {
  setBearer(session?.token ?? null)
  write(() => sessionStorage, SESSION, session)
}
