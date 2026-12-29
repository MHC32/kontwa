import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from './api'
import { useSession } from './session'

// MonCash, as the web till asks it (back-office/src/till/PaySheet.tsx): the money first, the ticket after.
// The till asks the API for a payment (an intent), MonCash prompts the customer's phone, the till asks again until it is paid.

export type IntentStatus = 'pending' | 'accepted' | 'declined'
export type Intent = { id: number; methodId: number; amountCents: number; status: IntentStatus; providerRef: string }

/**
 * How long the till waits for the customer. The API sets no end (payments/mobile.ts: a late payment still counts):
 * this is the life of a MonCash payment link, docs/moncash-api.md. A payment after it appears among the unused ones.
 */
export const MONCASH_WAIT_MS = 10 * 60_000

/** As the API refuses it (payments/mobile.ts), said with the way out. */
export const WHOLE_ONLY = 'MonCash ne prend que des gourdes entières : payez les centimes en espèces, avec « Payer en plusieurs fois ».'

/** A Haitian number typed without +509, as the API reads it (api/src/phone.ts): eight digits, from 2 to 5. */
export const isMonCashNumber = (digits: string) => /^[2-5]\d{7}$/.test(digits)

/** "37124588" → "3712 4588", as the prototype shows it while it is typed. */
export const spacedNumber = (digits: string) => digits.replace(/^(\d{4})(?=\d)/, '$1 ')

// Above the API's own: it may wait 10 s for a MonCash token, 10 s for the request, then 10 s to check it arrived.
const ASK_TIMEOUT_MS = 40_000

export type Ask = { clientId: string; methodId: number; amountCents: number; phone?: string }
export function useAskMobile() {
  const token = useSession().shift?.token
  return useMutation({ mutationFn: (body: Ask) => api<Intent>('/payment-intents', { method: 'POST', body, token, timeoutMs: ASK_TIMEOUT_MS }) })
}

/** Asks again every three seconds until the customer has answered. One query per request, for every screen that shows it. */
export function useIntent(id: number | undefined) {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['intent', id],
    queryFn: () => api<Intent>(`/payment-intents/${id}`, { token }),
    enabled: id !== undefined && !!token,
    refetchInterval: ({ state }) => (state.data && state.data.status !== 'pending' ? false : 3000),
  })
}

/** Paid, but never on a ticket: the customer confirmed after the seller gave up waiting. */
export function useUnusedIntents(methodId: number | undefined) {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['intents', 'unused', methodId],
    queryFn: () => api<{ intents: Array<Intent & { createdAt: string }> }>(`/payment-intents/unused?methodId=${methodId}`, { token }),
    enabled: methodId !== undefined && !!token,
    staleTime: 0,
  })
}
