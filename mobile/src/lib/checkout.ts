import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Method } from '../../../shared/basket'
import { api } from './api'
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
}

export type Payment =
  | { methodId: number; tenderedCents: number }
  | { methodId: number; amountCents: number; cardToken: string; pin?: string }
  | { methodId: number; points: number }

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

export function usePaymentMethods() {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => api<{ paymentMethods: Method[] }>('/payment-methods', { token }),
    enabled: !!token,
  })
}

export function useReceiptTexts() {
  const token = useSession().shift?.token
  return useQuery({ queryKey: ['receipt-texts'], queryFn: () => api<ReceiptTexts>('/settings/receipt', { token }), enabled: !!token })
}

/** Sends the sale. The same clientId sent again gets the same ticket back: a lost answer never sells twice. */
export function useSell() {
  const token = useSession().shift?.token
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SaleBody) => api<Sale>('/tickets', { method: 'POST', body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }), // the stock moved
  })
}
