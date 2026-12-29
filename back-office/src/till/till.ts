import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type Line, lineKey, type Method, type Product, saleItems } from '../../../shared/basket'
import type { Right } from '../auth/rights'
import type { Option } from '../catalog/modifiers'
import { api } from '../lib/api'
import type { PaperTicket } from '../receipt/paper'
import { type DiningTable, type Service, useRestaurant } from '../settings/restaurant'
import { type TillDiscount, useReceipt, useTillDiscounts } from '../settings/settings'
import type { TicketRow } from '../tickets/tickets'
import { isCut, SHELF, searchShelf } from './offline'

/** `token`: their card's code, when it was read at the till. It lets their points be spent, for this sale only. */
export type Buyer = { id: number; number: number; fullName: string; phone: string | null; cardId: number | null; points: number; token?: string }
export type Basket = {
  lines: Line[]
  discounts: TillDiscount[]
  buyer: Buyer | null
  note: string
  service: Service | null // in a restaurant
  table: Pick<DiningTable, 'id' | 'name'> | null
  /** Put aside before, and taken back. `saved`: what it held then, already served perhaps. */
  open: { id: number; version: number; name: string; tableId: number | null; saved: Array<{ key: string; quantity: number }> } | null
}
// The counting is shared with the Android till; the screens here keep importing it from this file.
export * from '../../../shared/basket'

export const EMPTY: Basket = { lines: [], discounts: [], buyer: null, note: '', service: null, table: null, open: null }

export type Payment =
  | { methodId: number; tenderedCents: number }
  | { methodId: number; amountCents: number; cardToken?: string; pin?: string }
  | { methodId: number; intentId: number }
  | { methodId: number; points: number }
export type Sale = Omit<PaperTicket, 'payments'> & {
  id: number
  changeCents: number
  payments: Array<{ name: string; kind: Method['kind']; amountCents: number; tenderedCents: number | null; card: { balanceCents: number } | null }>
  warnings?: Array<{ message: string }>
  cardEarned?: boolean
  waiting?: boolean // made without a connection, still on this device
}

/** Something that was put aside is no longer there: a manager has to agree, as for a cancelled sale. */
export const takenOff = ({ open, lines }: Basket) =>
  open?.saved.some((s) => (lines.find((l) => lineKey(l) === s.key)?.quantity ?? 0) < s.quantity) ?? false

const readShelf = () => api<{ products: Product[] }>(SHELF)
/** Asks the API; without a connection, searches the copy of the shelf kept on the device. */
async function readProducts(search: string, categoryId: number | null, favorite = false): Promise<{ products: Product[] }> {
  try {
    const query = { limit: '100', search, ...(categoryId && { categoryId: String(categoryId) }), ...(favorite && { favorite: 'true' }) }
    return await api(`/products?${new URLSearchParams(query)}`)
  } catch (error) {
    if (!isCut(error)) throw error
    return { products: searchShelf((await readShelf()).products, { search, categoryId, favorite }) }
  }
}
export const useProducts = (search: string, categoryId: number | null) =>
  useQuery({
    queryKey: ['till', 'products', search, categoryId],
    // ponytail: the first hundred; a shop with more finds the rest by searching or scanning.
    queryFn: () => readProducts(search, categoryId),
    placeholderData: (previous) => previous,
  })
/** The first tab of the till; without any, the tab is not there. 30 at most, chosen in the back-office for the whole shop. */
export const useFavorites = () => useQuery({ queryKey: ['till', 'products', 'favorites'], queryFn: () => readProducts('', null, true) })
/** Read as soon as the till opens, for the copies they leave behind (see public/caisse-sw.js): the network may be gone by the first sale. */
export function useOfflineCopies() {
  useQuery({ queryKey: ['till', 'shelf'], queryFn: readShelf, refetchInterval: 15 * 60_000, staleTime: 15 * 60_000 })
  useMethods()
  useTillDiscounts()
  useReceipt()
  useRestaurant()
}

/** One tile per item: the versions of a family, which the API sends side by side, stand behind a single one. */
export function tiles(products: Product[]): Product[][] {
  const result: Product[][] = []
  for (const p of products) {
    const last = result.at(-1)
    if (last && p.familyId !== null && last[0]?.familyId === p.familyId) last.push(p)
    else result.push([p])
  }
  return result
}

/** Every version, even those a search or the first hundred left out. */
export const useVersions = (familyId: number) =>
  useQuery({
    queryKey: ['till', 'products', 'family', familyId],
    queryFn: async () => {
      try {
        return await api<{ products: Product[] }>(`/products?${new URLSearchParams({ familyId: String(familyId), limit: '200' })}`)
      } catch (error) {
        if (!isCut(error)) throw error
        return { products: (await readShelf()).products.filter((p) => p.familyId === familyId) }
      }
    },
  })

/** The item of a scanned code, or null. Never a near match: a wrong item would be sold. */
export async function findByCode(code: string): Promise<Product | null> {
  const { products } = await readProducts(code, null)
  return products.find((p) => p.barcode === code) ?? null
}

export const useCategories = () =>
  useQuery({
    queryKey: ['till', 'categories'],
    queryFn: () => api<{ categories: Array<{ id: number; name: string; color: string | null; soldHere: boolean }> }>('/categories'),
  })
export const useMethods = () => useQuery({ queryKey: ['till', 'methods'], queryFn: () => api<{ paymentMethods: Method[] }>('/payment-methods') })

export const useBuyers = (search: string) =>
  useQuery({
    queryKey: ['till', 'customers', search],
    queryFn: () => api<{ customers: Buyer[] }>(`/customers/search?q=${encodeURIComponent(search)}`),
    enabled: search.length >= 2,
    placeholderData: (previous) => previous,
  })
export const useAddBuyer = () =>
  useMutation({ mutationFn: (body: { fullName: string; phone: string }) => api<Buyer>('/customers', { method: 'POST', body }) })

export type SaleBody = {
  clientId: string
  items: ReturnType<typeof saleItems>
  discountIds: number[]
  note?: string
  service?: Service
  openTicket?: { id: number; version: number }
  customerId?: number
  customerToken?: string
  approverPin?: string
  payments: Payment[]
}
export function useSell() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SaleBody) => api<Sale>('/tickets', { method: 'POST', body, timeoutMs: 20_000 }), // silence counts as no network

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['till', 'products'] }) // the stock moved
      queryClient.invalidateQueries({ queryKey: ['modifiers'] }) // refused because an extra changed: the next try shows the new one
      queryClient.invalidateQueries({ queryKey: ['shifts'] })
      queryClient.invalidateQueries({ queryKey: OPEN })
    },
  })
}

export type OpenTicketRow = {
  id: number
  name: string
  note: string | null
  service: Service | null
  tableId: number | null
  version: number
  createdAt: string
  employeeName: string
  lineCount: number
  grossCents: number
}
const OPEN = ['till', 'open']
export const useOpenTickets = () =>
  useQuery({ queryKey: OPEN, queryFn: () => api<{ openTickets: OpenTicketRow[] }>('/open-tickets'), staleTime: 0, refetchInterval: 30_000 })

/** The basket as it was left, at the prices of today. A discount the shop has removed since is gone from it. */
export async function readOpenTicket(id: number, discounts: TillDiscount[]): Promise<{ basket: Basket; goneItems: string[] }> {
  const t = await api<{
    id: number
    name: string
    note: string | null
    service: Service | null
    tableId: number | null
    version: number
    discountIds: number[]
    customer: Buyer | null
    goneItems: string[]
    lines: Array<{ item: Product; quantity: number; unitPriceCents: number | null; options: Option[]; note: string }>
  }>(`/open-tickets/${id}`)
  const lines = t.lines.map((l) => ({ ...l, unitPriceCents: l.item.priceCents ?? l.unitPriceCents ?? 0 }))
  const saved = lines.map((l) => ({ key: lineKey(l), quantity: l.quantity }))
  // An item no longer on sale counts as taken off: the API will say the same.
  if (t.goneItems.length) saved.push({ key: 'gone', quantity: 1 })
  return {
    goneItems: t.goneItems,
    basket: {
      lines,
      discounts: discounts.filter((d) => t.discountIds.includes(d.id)),
      buyer: t.customer,
      note: t.note ?? '',
      service: t.service,
      table: t.tableId === null ? null : { id: t.tableId, name: t.name },
      open: { id: t.id, version: t.version, name: t.name, tableId: t.tableId, saved },
    },
  }
}
export function usePutAside() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ basket, name, clientId, approval }: { basket: Basket; name: string; clientId: string; approval: { approverPin?: string } }) => {
      const body = {
        name,
        note: basket.note,
        service: basket.service,
        tableId: basket.service === 'here' ? (basket.table?.id ?? null) : null,
        customerId: basket.buyer?.id ?? null,
        discountIds: basket.discounts.map((d) => d.id),
        items: saleItems(basket.lines),
      }
      return basket.open
        ? api(`/open-tickets/${basket.open.id}`, { method: 'PUT', body: { ...body, ...approval, version: basket.open.version } })
        : api('/open-tickets', { method: 'POST', body: { ...body, clientId } })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: OPEN }),
  })
}
export function useDiscard(id: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { approverPin?: string }) => api(`/open-tickets/${id}/discard`, { method: 'POST', body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: OPEN }),
  })
}

export const useSplit = (id: number) =>
  useOpenChange((body: { version: number; clientId: string; name: string; items: ReturnType<typeof saleItems> }) =>
    api(`/open-tickets/${id}/split`, { method: 'POST', body }),
  )
export const useMerge = (id: number) =>
  useOpenChange((body: { version: number; other: { id: number; version: number } }) => api(`/open-tickets/${id}/merge`, { method: 'POST', body }))
function useOpenChange<T>(call: (body: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => queryClient.invalidateQueries({ queryKey: OPEN }) })
}

/** Checks a manager's PIN before the customer pays. The sale sends it again: this alone allows nothing. */
export const useApprove = () =>
  useMutation({
    mutationFn: async ({ rights, pin }: { rights: Right[]; pin: string }) => {
      for (const right of rights) await api('/approvals', { method: 'POST', body: { right, pin } })
    },
  })

/** What this person sold: the only tickets a seller opens without the right to see the others'. */
export type OwnTicket = Pick<TicketRow, 'id' | 'code' | 'kind' | 'status' | 'totalCents' | 'createdAt'>
export const useOwnTickets = (enabled: boolean) =>
  useQuery({ queryKey: ['till', 'tickets'], queryFn: () => api<{ tickets: OwnTicket[] }>('/tickets?limit=50'), enabled, staleTime: 0 })

export type Clock = { open: { id: number; inAt: string; storeName: string } | null; todayMinutes: number }
const CLOCK = ['till', 'clock']
export const useClock = () => useQuery({ queryKey: CLOCK, queryFn: () => api<Clock>('/timecards/mine'), staleTime: 0 })
export function usePunch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (way: 'in' | 'out') => api<Clock>(`/timecards/${way}`, { method: 'POST' }),
    onSuccess: (clock) => queryClient.setQueryData(CLOCK, clock),
  })
}

export type Intent = { id: number; amountCents: number; status: 'pending' | 'accepted' | 'declined' }
export const useAskMobile = () =>
  useMutation({
    mutationFn: (body: { clientId: string; methodId: number; amountCents: number; phone?: string }) =>
      api<Intent>('/payment-intents', { method: 'POST', body }),
  })
/** Asks again every three seconds until the customer has answered. */
export const useIntent = (id: number | undefined) =>
  useQuery({
    queryKey: ['till', 'intent', id],
    queryFn: () => api<Intent>(`/payment-intents/${id}`),
    enabled: id !== undefined,
    refetchInterval: ({ state }) => (state.data && state.data.status !== 'pending' ? false : 3000),
    gcTime: 0,
  })
/** Paid, but never turned into a ticket: the customer confirmed after the seller gave up. */
export const useUnusedIntents = (methodId: number) =>
  useQuery({
    queryKey: ['till', 'unused', methodId],
    queryFn: () => api<{ intents: Array<Intent & { createdAt: string }> }>(`/payment-intents/unused?methodId=${methodId}`),
    staleTime: 0,
  })
