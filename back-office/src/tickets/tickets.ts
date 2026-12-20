import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { formatQuantity } from '../lib/format'
import type { TicketTax } from '../receipt/paper'
import type { Service } from '../settings/restaurant'

type Kind = 'sale' | 'refund'
type Status = 'completed' | 'cancelled'

export type TicketRow = {
  id: number
  code: string
  kind: Kind
  status: Status
  totalCents: number
  refundedCents: number
  createdAt: string
  day: string // in Haiti: "2026-12-18"
  employeeName: string
  methods: string[]
  items: Array<{ name: string; quantity: number }>
}

export type TicketType = Kind | 'cancelled'
export type TicketList = {
  tickets: TicketRow[]
  total: number
  counts: Record<TicketType, number> // every type, whichever is shown
  netCents: number
  days: Array<{ day: string; count: number; netCents: number }> // whole days, even when a page cuts one
}

export type TicketItem = {
  lineId: number // the same item twice on a ticket, with other extras, is two lines
  options: Array<{ name: string; priceCents: number }>
  note?: string | null // in a restaurant: "sans piment"
  productId: number
  name: string
  quantity: number
  unitPriceCents: number // extras included
  lineTotalCents: number // what was paid, its share of the discount taken away
  discountCents: number
  addedTaxes: number[] // cents paid on top, one figure per tax
  refundedCents: number
  soldBy: 'unit' | 'weight'
  refundable: number
}

export type Ticket = Omit<TicketRow, 'methods' | 'items' | 'day'> & {
  roundingCents: number
  discounts: Array<{ name: string; cents: number }>
  note: string | null
  service?: Service | null
  orderName?: string | null
  recordedAt: string | null // sold without a connection: when it reached the API
  customer: { id: number; name: string; phone: string | null } | null
  taxes: TicketTax[]
  points: { earned: number; balance: number } | null
  pointsRefundableCents: number // goes back as points before anything else
  cardRefundableCents: number // then to the store card
  cancelledAt: string | null
  cancelReason: string | null
  cancelledByName: string | null
  cancelApprovedByName: string | null // whose PIN allowed it, when the seller could not alone
  approvedByName: string | null // the same, for a reserved discount or a refund
  refundOf: { id: number; code: string } | null
  refunds: Array<{ id: number; code: string; createdAt: string; totalCents: number }>
  items: TicketItem[]
  payments: Array<{ id: number; name: string; kind: string; amountCents: number; tenderedCents: number | null; changeCents: number }>
}

export type PaymentMethod = { id: number; name: string; kind: 'cash' | 'card' | 'mobile' | 'store_card' | 'points' | 'other' }

export const typeOf = (t: Pick<TicketRow, 'kind' | 'status'>): TicketType => (t.status === 'cancelled' ? 'cancelled' : t.kind)

/** "2 Huile 1 L, Farine 2 lb et 2 autres". */
export function itemsSummary(items: TicketRow['items']) {
  const names = items.map((i) => (i.quantity === 1 ? i.name : `${formatQuantity(i.quantity)} ${i.name}`))
  return names.length > 3 ? `${names.slice(0, 2).join(', ')} et ${names.length - 2} autres` : names.join(', ')
}

/** "Griot (Fromage, sans piment)". */
export function withOptions({ name, options, note }: { name: string; options: Array<{ name: string }>; note?: string | null | undefined }) {
  const said = [...options.map((o) => o.name), note].filter(Boolean)
  return said.length ? `${name} (${said.join(', ')})` : name
}

/** `filters` is a ready query string, e.g. "from=…&to=…&type=refund". */
export const useTickets = (filters: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['tickets', filters],
    queryFn: () => api<TicketList>(`/store/tickets?${filters}`),
    placeholderData: (previous) => previous, // the list stays on screen while the next one loads
  })

export const useTicket = (id: string | undefined) =>
  useQuery({ queryKey: ['ticket', id], queryFn: () => api<Ticket>(`/tickets/${id}`), enabled: id !== undefined })

export const usePaymentMethods = () =>
  useQuery({ queryKey: ['payment-methods'], queryFn: () => api<{ paymentMethods: PaymentMethod[] }>('/payment-methods') })

/** A cancel or a refund changes the ticket, the list and every figure of the dashboard; the items go back to the shelf, and the money to a store card. */
function useTicketAction<T, R = unknown>(id: number, action: 'cancel' | 'refund') {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: T) => api<R>(`/tickets/${id}/${action}`, { method: 'POST', body }),
    onSuccess: () =>
      Promise.all(
        [
          'ticket',
          'tickets',
          'summary',
          'team-sales',
          'items',
          'item',
          'stock',
          'cards',
          'card',
          'customers',
          'customer',
          'shifts',
          'reports',
          'till',
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      ),
  })
}

export const useCancelTicket = (id: number) => useTicketAction<{ reason: string; approverPin?: string }>(id, 'cancel')

export const useRefundTicket = (id: number) =>
  useTicketAction<
    { clientId: string; methodId: number; approverPin?: string; items: Array<{ productId: number; lineId: number; quantity: number }> },
    { id: number }
  >(id, 'refund')
