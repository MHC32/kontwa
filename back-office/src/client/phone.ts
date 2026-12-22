import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { ApiError, api } from '../lib/api'
import { setBearer } from '../lib/bearer'

/**
 * This browser as the customer's key: no account, no password. The shop gives a code, the API answers with a token
 * (who this phone is) and a secret (what signs its payment codes). Both stay here, never on a server in clear.
 * `lag` is how far this clock is from the API's, so a code made without a network is still the right one.
 */
export type Phone = { phoneId: number; token: string; secret: string; lag: number }

/** A shop that knows this customer, with their points and their card there. */
export type MyShop = {
  customerId: number
  fullName: string
  points: number
  businessName: string
  logoId: string | null
  design: string
  cardNumber: string | null
  cardStatus: string | null
}
export type Purchase = {
  id: number
  kind: 'sale' | 'refund'
  totalCents: number
  createdAt: string
  storeName: string
  address: string | null
  logoId: string | null
  points: number
}
type Linked = { phoneId: number; token: string | null; secret: string; now: number }
type Me = { shops: MyShop[]; now: number }
type Purchases = { purchases: Purchase[]; month: { totalCents: number; pointsEarned: number } }

const KEY = 'kontwa-phone'
const listeners = new Set<() => void>()

function stored(): Phone | null {
  try {
    const phone = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Phone | null
    return phone && typeof phone.token === 'string' && typeof phone.secret === 'string' ? phone : null
  } catch {
    return null
  }
}

let phone = stored()
setBearer(phone?.token ?? null) // this page speaks for the customer only: no back-office session is used here

export function savePhone(next: Phone | null) {
  phone = next
  setBearer(next?.token ?? null)
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage is blocked (a private window): the phone works until the page is closed.
  }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const usePhone = () => useSyncExternalStore(subscribe, () => phone)

/**
 * The shop's code. The first one makes this browser the customer's; with a phone already here, its token goes along
 * and the shop is added to it. A token the API no longer knows gets a new phone: a fresh code always mends things.
 */
export async function link(code: string): Promise<void> {
  const linked = await api<Linked>('/customer/link', { method: 'POST', body: { code } })
  savePhone({ phoneId: linked.phoneId, token: linked.token ?? phone!.token, secret: linked.secret, lag: linked.now - Date.now() })
}

/** Nothing of the customer stays here, nor on the server's side of this phone. Their points stay at the shop. */
export async function leave(): Promise<void> {
  await api('/customer/phone', { method: 'DELETE' })
  savePhone(null)
}

export function useMe() {
  const token = usePhone()?.token
  const me = useQuery({ queryKey: ['me', token], queryFn: () => api<Me>('/customer/me'), enabled: !!token })
  // The shop cut this phone off, or another one was linked: back to the code screen.
  const gone = me.error instanceof ApiError && me.error.status === 401
  useEffect(() => {
    if (gone) savePhone(null)
  }, [gone])
  // A clock that is wrong would show codes nobody accepts: the gap is kept for when there is no network.
  const lag = me.data ? me.data.now - me.dataUpdatedAt : null
  useEffect(() => {
    if (phone && lag !== null && Math.abs(lag - phone.lag) > 2000) savePhone({ ...phone, lag })
  }, [lag])
  return me
}

export const usePurchases = () =>
  useInfiniteQuery({
    queryKey: ['purchases', usePhone()?.token],
    queryFn: ({ pageParam }) => api<Purchases>(`/customer/purchases${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.purchases.length === 30 ? page.purchases.at(-1)?.id : undefined),
  })
