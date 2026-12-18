import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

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
  employeeName: string
  methods: string[]
}

export type TicketItem = {
  productId: number
  name: string
  quantity: number
  unitPriceCents: number
  lineTotalCents: number
  soldBy: 'unit' | 'weight'
  refundable: number
}

export type Ticket = Omit<TicketRow, 'methods'> & {
  roundingCents: number
  cancelledAt: string | null
  cancelReason: string | null
  cancelledByName: string | null
  refundOf: { id: number; code: string } | null
  refunds: Array<{ id: number; code: string; createdAt: string; totalCents: number }>
  items: TicketItem[]
  payments: Array<{ id: number; name: string; kind: string; amountCents: number; tenderedCents: number | null; changeCents: number }>
}

export type PaymentMethod = { id: number; name: string; kind: 'cash' | 'card' | 'mobile' | 'other' }

/** `filters` is a ready query string, e.g. "from=…&to=…&type=refund". */
export const useTickets = (filters: string) =>
  useInfiniteQuery({
    queryKey: ['tickets', filters],
    queryFn: ({ pageParam }) =>
      api<{ tickets: TicketRow[]; nextBefore: number | null }>(`/store/tickets?${filters}${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore,
  })

export const useTicket = (id: string) => useQuery({ queryKey: ['ticket', id], queryFn: () => api<Ticket>(`/tickets/${id}`) })

export const useEmployees = () =>
  useQuery({ queryKey: ['employees'], queryFn: () => api<{ employees: Array<{ id: number; fullName: string }> }>('/employees') })

export const usePaymentMethods = () =>
  useQuery({ queryKey: ['payment-methods'], queryFn: () => api<{ paymentMethods: PaymentMethod[] }>('/payment-methods') })

/** A cancel or a refund changes the ticket, the list and every figure of the dashboard. */
function useTicketAction<T>(id: number, action: 'cancel' | 'refund') {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: T) => api(`/tickets/${id}/${action}`, { method: 'POST', body }),
    onSuccess: () => Promise.all(['ticket', 'tickets', 'summary'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

export const useCancelTicket = (id: number) => useTicketAction<{ reason: string }>(id, 'cancel')

export const useRefundTicket = (id: number) =>
  useTicketAction<{ clientId: string; methodId: number; items: Array<{ productId: number; quantity: number }> }>(id, 'refund')
