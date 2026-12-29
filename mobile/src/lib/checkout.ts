import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Method } from '../../../shared/basket'
import { api } from './api'
import { isCut, needsNetwork, remembered } from './offline'
import { useSession } from './session'

/** The ticket the API wrote, as it is printed. Its totals are the server's, never the phone's. */
export type Sale = {
  id: number
  code: string | null
  createdAt: string
  totalCents: number
  changeCents: number
  items: Array<{ lineId: number; name: string; quantity: number; lineTotalCents: number }>
  payments: Array<{ name: string; amountCents: number; tenderedCents: number | null }>
  /** Made without a connection: on the phone, waiting to be sent. */
  waiting?: boolean
}

export type Payment =
  | { methodId: number; tenderedCents: number }
  | { methodId: number; amountCents: number; cardToken: string; pin?: string }
  | { methodId: number; points: number }
  | { methodId: number; intentId: number } // MonCash: a request the customer has accepted

export type SaleBody = {
  clientId: string
  items: Array<{ productId: number; quantity: number; unitPriceCents?: number }>
  payments: Payment[]
  customerId?: number
  customerToken?: string // their card or phone, read now: needed to spend their points
}

/** The words the shop puts on its receipts. */
export type ReceiptTexts = { header: string; footer: string }

// ponytail: Math.random, not a secure source; the id only stops a resent sale from counting twice. expo-crypto if it ever must be unguessable.
export const newClientId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16)
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })

/** Kept on the phone too: without them no sale can be paid in cash the day the network is gone. */
export function usePaymentMethods() {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => remembered(till!.storeId, '/payment-methods', () => api<{ paymentMethods: Method[] }>('/payment-methods', { token })),
    enabled: !!token && !!till,
  })
}

export function useReceiptTexts() {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['receipt-texts'],
    queryFn: () => remembered(till!.storeId, '/settings/receipt', () => api<ReceiptTexts>('/settings/receipt', { token })),
    enabled: !!token && !!till,
  })
}

/** The money is already in the shop's MonCash: only the ticket is missing, and sending it again never counts it twice. */
export const LOST_ANSWER_MONCASH = 'Pas de réponse du serveur. L’argent MonCash est reçu : enregistrez la vente encore, elle ne comptera qu’une fois.'
export const LOST_ANSWER =
  'Pas de réponse du serveur : la vente est peut-être déjà passée. Réessayez avec la même carte avant d’encaisser en espèces.'

/**
 * Sends the sale. The same clientId sent again gets the same ticket back: a lost answer never sells twice.
 * No answer at all: a sale paid in cash is kept on the phone by `keep`, and leaves later; any other is refused, saying why.
 */
export function useSell() {
  const token = useSession().shift?.token
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ body, keep }: { body: SaleBody; keep: () => Sale }) => {
      try {
        return await api<Sale>('/tickets', { method: 'POST', body, token })
      } catch (error) {
        if (!isCut(error)) throw error
        // A card or points may have been charged before the answer was lost: the same sale, sent again, is the safe way.
        if (needsNetwork(body)) throw new Error(body.payments.some((p) => 'intentId' in p) ? LOST_ANSWER_MONCASH : LOST_ANSWER)
        try {
          return keep()
        } catch {
          throw new Error('Ce téléphone refuse de garder la vente : attendez le réseau.')
        }
      }
    },
    onSuccess: (sale) => {
      if (!sale.waiting) void queryClient.invalidateQueries({ queryKey: ['products'] }) // the stock moved
    },
  })
}
