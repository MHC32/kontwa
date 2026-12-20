import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { TillRight } from '../auth/rights'
import type { Option } from '../catalog/modifiers'
import { api } from '../lib/api'
import { lineTotalCents, type RoundingRule, roundCash, taxCents } from '../lib/format'
import type { PaperTicket } from '../receipt/paper'
import { type TillDiscount, useReceipt, useTillDiscounts } from '../settings/settings'
import type { TicketRow } from '../tickets/tickets'
import { isCut, SHELF, searchShelf } from './offline'

export type Product = {
  id: number
  name: string
  categoryId: number | null
  barcode: string | null
  soldBy: 'unit' | 'weight'
  priceCents: number | null // null: typed at each sale
  stock: number
  trackStock: boolean
  photoId: string | null
  familyId: number | null // a version of an item sold in several sizes or colours
  familyName: string | null
  optionValues: string[] | null
  color: string | null
  description: string | null
  modifierIds: number[] // the questions to ask before it goes in the basket
  taxes: Array<{ id: number; name: string; rate: number; included: boolean }> // in this shop
}
/** The price is the item's own; its extras come on top. */
export type Line = { item: Product; quantity: number; unitPriceCents: number; options: Option[] }
export type Buyer = { id: number; number: number; fullName: string; phone: string | null; cardId: number | null; points: number }
export type Basket = {
  lines: Line[]
  discounts: TillDiscount[]
  buyer: Buyer | null
  note: string
  open: { id: number; version: number; name: string } | null // put aside before, and taken back
}
export const EMPTY: Basket = { lines: [], discounts: [], buyer: null, note: '', open: null }

export type Method = {
  id: number
  name: string
  kind: 'cash' | 'card' | 'mobile' | 'store_card' | 'points' | 'other'
  roundingStepCents: number | null
  roundingRule: RoundingRule
  asksPhone: boolean // the provider calls the customer's phone
}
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

/** The same item with other extras is another line. */
export const lineKey = ({ item, options }: Pick<Line, 'item' | 'options'>) => [item.id, ...options.map((o) => o.id).sort((a, b) => a - b)].join('+')
export const linePrice = (line: Line) => line.unitPriceCents + line.options.reduce((sum, o) => sum + o.priceCents, 0)

/** Each line's share of the discount, cut exactly as the API cuts it, and the taxes counted on what is left: one figure per tax. */
function share(lines: Line[], gross: number, off: number) {
  const found = new Map<number, { id: number; name: string; rate: number; included: boolean; cents: number }>()
  const shared: Array<Line & { grossCents: number; offCents: number }> = []
  let running = 0
  let given = 0
  for (const line of lines) {
    const full = lineTotalCents(linePrice(line), line.quantity)
    running += full
    const until = gross ? Math.floor((off * running) / gross) : 0
    const paid = full - (until - given)
    shared.push({ ...line, grossCents: full, offCents: until - given })
    given = until
    const inside = line.item.taxes.reduce((sum, t) => sum + (t.included ? t.rate : 0), 0)
    for (const { id, name, rate, included } of line.item.taxes) {
      found.set(id, { id, name, rate, included, cents: (found.get(id)?.cents ?? 0) + taxCents(paid, rate, inside) })
    }
  }
  return { shared, taxes: [...found.values()] }
}

/** The price of a basket, worked out like the API so the seller can say it before anything is sent. The API has the last word. */
export function totals({ lines, discounts }: Pick<Basket, 'lines' | 'discounts'>) {
  const gross = lines.reduce((sum, l) => sum + lineTotalCents(linePrice(l), l.quantity), 0)
  // Each one on the full price, then added up.
  const offs = discounts.map((d) => ({
    id: d.id,
    name: d.name,
    cents: d.kind === 'amount' ? d.value : Math.floor((gross * d.value + 5000) / 10_000),
  }))
  const off = offs.reduce((sum, d) => sum + d.cents, 0)
  const { shared, taxes } = share(lines, gross, off)
  const added = taxes.filter((t) => !t.included)
  return { gross, off, offs, lines: shared, taxes, added, total: gross - off + added.reduce((sum, t) => sum + t.cents, 0) }
}
/** One point pays one gourde. */
export const POINT_CENTS = 100
export const cashDue = (totalCents: number, method: Method) => roundCash(totalCents, method.roundingStepCents, method.roundingRule)

/** Notes a customer is likely to hand over: the exact amount, then the next round ones. */
export function quickCash(dueCents: number): number[] {
  const notes = [100, 250, 500, 1000, 5000].map((htg) => Math.ceil(dueCents / (htg * 100)) * htg * 100)
  return [...new Set([dueCents, ...notes])].sort((a, b) => a - b).slice(0, 4)
}

/** One more of an item, or a weight on top of the first. */
export function withItem(lines: Line[], item: Product, quantity: number, unitPriceCents: number, options: Option[] = []): Line[] {
  const key = lineKey({ item, options })
  if (!lines.some((l) => lineKey(l) === key)) return [...lines, { item, quantity, unitPriceCents, options }]
  return lines.map((l) => (lineKey(l) === key ? { ...l, unitPriceCents, quantity: Math.round((l.quantity + quantity) * 1000) / 1000 } : l))
}

export const saleItems = (lines: Line[]) =>
  lines.map(({ item, quantity, unitPriceCents, options }) => ({
    productId: item.id,
    quantity,
    ...(item.priceCents === null && { unitPriceCents }),
    ...(options.length > 0 && { optionIds: options.map((o) => o.id) }),
  }))

const readShelf = () => api<{ products: Product[] }>(SHELF)
/** Asks the API; without a connection, searches the copy of the shelf kept on the device. */
async function readProducts(search: string, categoryId: number | null): Promise<{ products: Product[] }> {
  try {
    return await api(`/products?${new URLSearchParams({ limit: '100', search, ...(categoryId && { categoryId: String(categoryId) }) })}`)
  } catch (error) {
    if (!isCut(error)) throw error
    return { products: searchShelf((await readShelf()).products, { search, categoryId }) }
  }
}
export const useProducts = (search: string, categoryId: number | null) =>
  useQuery({
    queryKey: ['till', 'products', search, categoryId],
    // ponytail: the first hundred; a shop with more finds the rest by searching or scanning.
    queryFn: () => readProducts(search, categoryId),
    placeholderData: (previous) => previous,
  })
/** Read as soon as the till opens, for the copies they leave behind (see public/caisse-sw.js): the network may be gone by the first sale. */
export function useOfflineCopies() {
  useQuery({ queryKey: ['till', 'shelf'], queryFn: readShelf, refetchInterval: 15 * 60_000, staleTime: 15 * 60_000 })
  useMethods()
  useTillDiscounts()
  useReceipt()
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
    queryFn: () => api<{ categories: Array<{ id: number; name: string; color: string | null; itemCount: number }> }>('/categories'),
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
  openTicket?: { id: number; version: number }
  customerId?: number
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
    version: number
    discountIds: number[]
    customer: Buyer | null
    goneItems: string[]
    lines: Array<{ item: Product; quantity: number; unitPriceCents: number | null; options: Option[] }>
  }>(`/open-tickets/${id}`)
  return {
    goneItems: t.goneItems,
    basket: {
      lines: t.lines.map((l) => ({ ...l, unitPriceCents: l.item.priceCents ?? l.unitPriceCents ?? 0 })),
      discounts: discounts.filter((d) => t.discountIds.includes(d.id)),
      buyer: t.customer,
      note: t.note ?? '',
      open: { id: t.id, version: t.version, name: t.name },
    },
  }
}
export function usePutAside() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ basket, name, clientId }: { basket: Basket; name: string; clientId: string }) => {
      const body = {
        name,
        note: basket.note,
        customerId: basket.buyer?.id ?? null,
        discountIds: basket.discounts.map((d) => d.id),
        items: saleItems(basket.lines),
      }
      return basket.open
        ? api(`/open-tickets/${basket.open.id}`, { method: 'PUT', body: { ...body, version: basket.open.version } })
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

/** Checks a manager's PIN before the customer pays. The sale sends it again: this alone allows nothing. */
export const useApprove = () => useMutation({ mutationFn: (body: { right: TillRight; pin: string }) => api('/approvals', { method: 'POST', body }) })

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
