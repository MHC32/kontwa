import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from './api'
import { phoneToken } from './push'
import { readPhone, type SavedPhone, savePhone } from './saved'

/** A shop that knows this customer, with their points and their card there. */
export type MyShop = {
  customerId: number
  fullName: string
  points: number
  businessName: string
  logoId: string | null
  design: string
  cardNumber: string | null
  balanceCents: number | null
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

type Customer = {
  phone: SavedPhone | null
  /** The shop's code: the first one makes this phone the customer's, the next ones add shops. */
  link: (code: string) => Promise<void>
  /** Nothing of the customer stays on this phone. */
  leave: () => Promise<void>
}
const CustomerContext = createContext<Customer | null>(null)

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [phone, setPhone] = useState<SavedPhone | null | undefined>(undefined)
  const queryClient = useQueryClient()
  const keep = useCallback(async (next: SavedPhone | null) => {
    await savePhone(next)
    setPhone(next)
  }, [])
  useEffect(() => {
    readPhone().then(setPhone)
  }, [])

  const token = phone?.token
  const me = useQuery({
    queryKey: ['me', token],
    queryFn: () => api<{ shops: MyShop[]; now: number }>('/customer/me', { token }),
    enabled: !!token,
  })
  // The server cut this phone off: another one was linked, or the shop removed it.
  const gone = me.error instanceof ApiError && me.error.status === 401
  useEffect(() => {
    if (gone) keep(null)
  }, [gone, keep])
  // A phone whose clock is wrong would show codes nobody accepts: the difference is kept, for when there is no network.
  const lag = me.data ? me.data.now - me.dataUpdatedAt : null
  useEffect(() => {
    if (phone && lag !== null && Math.abs(lag - phone.lag) > 2000) keep({ ...phone, lag })
  }, [phone, lag, keep])
  useEffect(() => {
    if (token) followShops(token)
  }, [token])

  const value = useMemo<Customer>(
    () => ({
      phone: phone ?? null,
      link: async (code) => {
        const linked = await api<Linked>('/customer/link', { method: 'POST', token, body: { code } })
        await keep({ phoneId: linked.phoneId, token: linked.token ?? token!, secret: linked.secret, lag: linked.now - Date.now() })
        await queryClient.invalidateQueries({ queryKey: ['me'] })
      },
      leave: async () => {
        await api('/customer/phone', { method: 'DELETE', token })
        await keep(null)
      },
    }),
    [phone, token, keep, queryClient],
  )
  if (phone === undefined) return null
  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>
}

export function useCustomer(): Customer {
  const customer = useContext(CustomerContext)
  if (!customer) throw new Error('useCustomer outside CustomerProvider')
  return customer
}

export function useMe() {
  const token = useCustomer().phone?.token
  return useQuery({
    queryKey: ['me', token],
    queryFn: () => api<{ shops: MyShop[]; now: number }>('/customer/me', { token }),
    enabled: !!token,
  })
}

/** Purchases are told on this phone, when its owner allows it. `ask` shows Android's question. */
export async function followShops(token: string, ask = false): Promise<boolean> {
  const push = await phoneToken(ask)
  if (!push) return false
  return api('/customer/push-token', { method: 'PUT', token, body: { token: push } }).then(
    () => true,
    () => false,
  )
}

/** One point is one gourde. In a shop that took some back, the count can be under zero: nothing to spend there. */
export const spendable = (shops: MyShop[]) => shops.reduce((sum, s) => sum + Math.max(0, s.points), 0)
