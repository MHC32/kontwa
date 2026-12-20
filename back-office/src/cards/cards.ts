import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { DesignId } from './designs'

export type StoreCard = {
  id: number
  customerId: number
  holderName: string
  cardNumber: string // printed on the card; it cannot pay, only the code on the chip can
  customerNumber: number
  customerPoints: number
  customerPhone: string | null
  design: DesignId
  balanceCents: number
  status: 'active' | 'blocked'
  createdAt: string
}
export type Movement = {
  id: number
  kind: 'top_up' | 'top_up_reversal' | 'payment' | 'refund' | 'cancel'
  amountCents: number // negative when the customer spends
  balanceAfterCents: number
  createdAt: string
  employeeName: string
  ticketId: number | null
  ticketCode: string | null
  reason: string | null
  reversed: boolean
}
export type CardEvent = {
  id: number
  kind: 'created' | 'blocked' | 'replaced' | 'pin_blocked'
  reason: string | null
  createdAt: string
  employeeName: string | null // null: the card blocked itself
}
export type CardDetail = StoreCard & { movements: Movement[]; events: CardEvent[] }
/** The code to write on the chip. The API gives it once and cannot give it again. */
export type NewChip = StoreCard & { token: string }

export const useCards = () => useQuery({ queryKey: ['cards'], queryFn: () => api<{ cards: StoreCard[]; owedCents: number }>('/store-cards') })

export const useCard = (id: string) => useQuery({ queryKey: ['card', id], queryFn: () => api<CardDetail>(`/store-cards/${id}`) })

export const lookupCard = (token: string) => api<StoreCard>('/store-cards/lookup', { method: 'POST', body: { token } })

function useCardChange<T, R>(call: (input: T) => Promise<R>, alsoStale: string[] = []) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: call,
    // Also after an error: if only the answer was lost, the screen shows what was really saved.
    onSettled: () =>
      Promise.all(['cards', 'card', 'customers', 'customer', ...alsoStale].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

export const useCreateCard = () =>
  useCardChange((body: { customerId?: number; holderName?: string; phone?: string; pin: string; design?: DesignId; offeredReason?: string }) =>
    api<NewChip>('/store-cards', { method: 'POST', body }),
  )

export const useTopUp = (id: number) =>
  useCardChange((body: { clientId: string; amountCents: number; methodId: number }) =>
    api<{ balanceCents: number }>(`/store-cards/${id}/top-ups`, { method: 'POST', body }),
  )

export const useCancelTopUp = (id: number, topUpId: number) =>
  useCardChange((reason: string) =>
    api<{ balanceCents: number }>(`/store-cards/${id}/top-ups/${topUpId}/cancel`, { method: 'POST', body: { reason } }),
  )

export const useBlockCard = (id: number) => useCardChange((reason: string) => api(`/store-cards/${id}/block`, { method: 'POST', body: { reason } }))

export const useReplaceCard = (id: number) =>
  useCardChange((body: { pin: string; reason: string }) => api<NewChip>(`/store-cards/${id}/replace`, { method: 'POST', body }))

export type TillItem = { id: number; name: string; priceCents: number | null; soldBy: 'unit' | 'weight' }
export const useTillItems = (search: string) =>
  useQuery({
    queryKey: ['items', 'till', search],
    queryFn: () => api<{ products: TillItem[] }>(`/products?limit=6&search=${encodeURIComponent(search)}`),
    placeholderData: (previous) => previous,
  })

export type CardSale = {
  clientId: string
  items: Array<{ productId: number; quantity: number }>
  payments: [{ methodId: number; amountCents: number; cardToken: string; pin?: string }]
}
export type CardSaleDone = { id: number; code: string; totalCents: number; payments: Array<{ card: { id: number; balanceCents: number } | null }> }

export const usePayByCard = () =>
  useCardChange(
    (body: CardSale) => api<CardSaleDone>('/tickets', { method: 'POST', body }),
    ['stock', 'tickets', 'summary', 'team-sales', 'items', 'item'],
  )
