import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { TillRight } from '../auth/rights'
import type { Option } from '../catalog/modifiers'
import { api } from '../lib/api'
import { lineTotalCents, type RoundingRule, roundCash, taxCents } from '../lib/format'
import type { PaperTicket } from '../receipt/paper'
import type { TillDiscount } from '../settings/settings'
import type { TicketRow } from '../tickets/tickets'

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
export type Basket = { lines: Line[]; discount: TillDiscount | null; buyer: Buyer | null }
export const EMPTY: Basket = { lines: [], discount: null, buyer: null }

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
}

/** The same item with other extras is another line. */
export const lineKey = ({ item, options }: Pick<Line, 'item' | 'options'>) => [item.id, ...options.map((o) => o.id).sort((a, b) => a - b)].join('+')
export const linePrice = (line: Line) => line.unitPriceCents + line.options.reduce((sum, o) => sum + o.priceCents, 0)

/** The taxes put on top, one figure per tax. Each line first takes its share of the discount, cut exactly as the API cuts it. */
function addedTaxes(lines: Line[], gross: number, off: number) {
  const found = new Map<number, { id: number; name: string; rate: number; cents: number }>()
  let running = 0
  let given = 0
  for (const line of lines) {
    const full = lineTotalCents(linePrice(line), line.quantity)
    running += full
    const until = gross ? Math.floor((off * running) / gross) : 0
    const paid = full - (until - given)
    given = until
    const inside = line.item.taxes.reduce((sum, t) => sum + (t.included ? t.rate : 0), 0)
    for (const { id, name, rate, included } of line.item.taxes) {
      if (!included) found.set(id, { id, name, rate, cents: (found.get(id)?.cents ?? 0) + taxCents(paid, rate, inside) })
    }
  }
  return [...found.values()]
}

/** The price of a basket, worked out like the API so the seller can say it before anything is sent. The API has the last word. */
export function totals({ lines, discount }: Basket) {
  const gross = lines.reduce((sum, l) => sum + lineTotalCents(linePrice(l), l.quantity), 0)
  const off = !discount ? 0 : discount.kind === 'amount' ? discount.value : Math.floor((gross * discount.value + 5000) / 10_000)
  const added = addedTaxes(lines, gross, off)
  return { gross, off, added, total: gross - off + added.reduce((sum, t) => sum + t.cents, 0) }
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

export const useProducts = (search: string, categoryId: number | null) =>
  useQuery({
    queryKey: ['till', 'products', search, categoryId],
    // ponytail: the first hundred; a shop with more finds the rest by searching or scanning.
    queryFn: () =>
      api<{ products: Product[] }>(
        `/products?${new URLSearchParams({ limit: '100', search, ...(categoryId && { categoryId: String(categoryId) }) })}`,
      ),
    placeholderData: (previous) => previous,
  })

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
    queryFn: () => api<{ products: Product[] }>(`/products?${new URLSearchParams({ familyId: String(familyId), limit: '200' })}`),
  })

/** The item of a scanned code, or null. Never a near match: a wrong item would be sold. */
export async function findByCode(code: string): Promise<Product | null> {
  const { products } = await api<{ products: Product[] }>(`/products?${new URLSearchParams({ search: code, limit: '100' })}`)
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
  discountId?: number
  customerId?: number
  approverPin?: string
  payments: Payment[]
}
export function useSell() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SaleBody) => api<Sale>('/tickets', { method: 'POST', body }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['till', 'products'] }) // the stock moved
      queryClient.invalidateQueries({ queryKey: ['modifiers'] }) // refused because an extra changed: the next try shows the new one
      queryClient.invalidateQueries({ queryKey: ['shifts'] })
    },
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
