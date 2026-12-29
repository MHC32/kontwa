import { useMutation, useQuery } from '@tanstack/react-query'
import { ApiError, api } from './api'
import { isCut, NEEDS_NETWORK } from './offline'
import { useSession } from './session'

// MonCash, as the web till asks it (back-office/src/till/PaySheet.tsx): the money first, the ticket after.
// The till asks the API for a payment (an intent), MonCash prompts the customer's phone, the till asks again until it is paid.

/** `cancelled`: the seller gave up waiting. Money confirmed after it still counts: it comes back among the unused ones. */
export type IntentStatus = 'pending' | 'accepted' | 'declined' | 'cancelled'
/**
 * `expiresAt`: when the till stops waiting. `transactionId`: MonCash's number for the payment, once it is paid (never
 * with the simulator). Both optional: an older API does not send them.
 */
export type Intent = {
  id: number
  methodId: number
  amountCents: number
  status: IntentStatus
  providerRef: string
  expiresAt?: string
  transactionId?: string | null
}

/**
 * How long the till waits for the customer when the API gives no end, the API's own rule (payments/mobile.ts): 10
 * minutes. The request stays open after it: a payment confirmed later appears among the unused ones.
 */
export const MONCASH_WAIT_MS = 10 * 60_000

/**
 * When the till stops waiting: the API's `expiresAt`, unless this phone cannot use it. Missing, already past (the same
 * request asked again after its end: the customer is prompted again, so the wait starts again) or further than the
 * rule allows (a phone clock set wrong): the usual 10 minutes from now.
 */
export function waitUntil(expiresAt: string | undefined, now = Date.now()): number {
  const end = expiresAt ? Date.parse(expiresAt) : Number.NaN
  return end > now && end <= now + MONCASH_WAIT_MS ? end : now + MONCASH_WAIT_MS
}

/** The API's refusals that only the owner can lift, in the seller's words: who fixes it, where, and what to do now. */
const OWNER_FIXES: Record<string, string> = {
  moncash_not_connected:
    'MonCash n’est pas branché pour ce magasin : le propriétaire doit le faire dans les Réglages du back-office. Encaissez autrement en attendant.',
  moncash_keys_refused:
    'MonCash refuse les clés de ce magasin : le propriétaire doit les vérifier dans les Réglages du back-office. Encaissez autrement en attendant.',
  moncash_keys_unreadable:
    'Les clés MonCash de ce magasin ne se lisent plus : le propriétaire doit les enregistrer à nouveau dans les Réglages du back-office. Encaissez autrement en attendant.',
}
/** The owner's fix when MonCash cannot be used in this shop, or undefined. */
export const ownerFix = (error: unknown) => (error instanceof ApiError ? OWNER_FIXES[error.code] : undefined)
/** What the seller reads when a MonCash call fails. */
export const mobileError = (error: Error) => ownerFix(error) ?? (isCut(error) ? NEEDS_NETWORK : error.message)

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

/**
 * The seller gives up waiting. The API answers the request after a last look: `cancelled`, or `accepted` when the
 * customer paid in the meantime. Same long wait as the request: the API may ask MonCash first.
 */
export function useCancelMobile() {
  const token = useSession().shift?.token
  return useMutation({
    mutationFn: (id: number) => api<Intent>(`/payment-intents/${id}/cancel`, { method: 'POST', token, timeoutMs: ASK_TIMEOUT_MS }),
  })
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
