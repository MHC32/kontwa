import { router } from 'expo-router'
import { POINT_CENTS, saleItems, totals } from '../../../shared/basket'
import { ApiError, api } from './api'
import { type MobilePart, useBasket } from './basket'
import { type Payment, type Sale, usePaymentMethods, useSell } from './checkout'
import { isCut, keepSale, NEEDS_NETWORK } from './offline'
import { isPayCode } from './pay-code'
import { useSession } from './session'

/** Who was read, from a card or a phone. `id` is their card's, null when they have none; `token` pays with it. */
export type Holder = {
  token: string
  customerId: number
  holderName: string
  customerPoints: number
  id: number | null
  balanceCents: number | null
  /** The customer's own choice, on their phone. */
  usePoints: boolean
}

/**
 * A card's code, or what a customer's phone shows: the API says whose it is.
 * Without a connection nobody can be read: the seller is told to take cash, not only that the network failed.
 */
export async function readHolder(value: string, session: string): Promise<Holder> {
  try {
    if (isPayCode(value)) return await api<Holder>('/phone-taps', { method: 'POST', token: session, body: { code: value } })
    const card = await api<Omit<Holder, 'token' | 'usePoints'>>('/store-cards/lookup', { method: 'POST', token: session, body: { token: value } })
    return { ...card, token: value, usePoints: false }
  } catch (error) {
    throw isCut(error) ? new Error(NEEDS_NETWORK) : error
  }
}

export const NOT_ACCEPTED = 'MonCash n’a pas encore accepté : attendez la réponse du client avant de valider.'

/** What leaves the receipt screen open: the usual end of a sale. */
const toReceipt = () => {
  router.dismissTo('/vendeur')
  router.push('/vendeur/recu')
}

/**
 * The bill of the basket, what points and MonCash already pay, and the one way to send the sale: every payment screen
 * uses it. `left`: what is still to pay another way.
 */
export function usePay() {
  const { lines, saleId, buyer, points, parts, finish } = useBasket()
  const { till, shift, start } = useSession()
  const methods = usePaymentMethods()
  const sell = useSell()
  const { total } = totals({ lines, discounts: [] })
  const method = (kind: string) => methods.data?.paymentMethods.find((m) => m.kind === kind)
  // A refused or cancelled request pays nothing: it is left out until someone takes it off.
  const mobile = parts.filter((p): p is MobilePart => p.kind === 'mobile' && p.status !== 'declined' && p.status !== 'cancelled')
  const byPhone = mobile.reduce((sum, p) => sum + p.cents, 0)
  /** The points someone can spend here: one is one gourde, and what the phone pays is never paid twice. */
  const spendable = (has: number) => (method('points') ? Math.max(0, Math.min(has, Math.floor((total - byPhone) / POINT_CENTS))) : 0)
  const used = spendable(points)

  const send = (
    payments: Payment[],
    onRefused: (error: Error) => void,
    who: { customerId?: number; points: number; customerToken?: string } = { customerId: buyer?.id, points: used, customerToken: buyer?.token },
    onSold: (sale: Sale) => void = toReceipt,
  ) => {
    const pointsMethod = method('points')
    if (sell.isPending || !till || !shift) return
    // Money still on its way is not money received: nothing is handed over before MonCash says yes.
    if (mobile.some((p) => p.status !== 'accepted')) return onRefused(new Error(NOT_ACCEPTED))
    const body = {
      clientId: saleId,
      items: saleItems(lines),
      payments: [
        ...(who.points && pointsMethod ? [{ methodId: pointsMethod.id, points: who.points }] : []),
        ...mobile.map((p) => ({ methodId: p.methodId, intentId: p.intentId })),
        ...payments,
      ],
      ...(who.customerId && { customerId: who.customerId }),
      ...(who.points && who.customerToken && { customerToken: who.customerToken }),
    }
    const keep = () => keepSale(body, lines, methods.data?.paymentMethods ?? [], { id: shift.seller.id, storeId: till.storeId })
    sell.mutate(
      { body, keep },
      {
        onSuccess: (sale) => {
          finish(sale)
          onSold(sale)
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === 401 && error.code !== 'card_pin_invalid') {
            start(null)
            router.replace('/vendeur/pin')
            return
          }
          if (error instanceof ApiError && error.code === 'shift_required') return router.push('/vendeur/ouvrir')
          onRefused(error)
        },
      },
    )
  }
  return { total, used, left: total - used * POINT_CENTS - byPhone, method, spendable, send, pending: sell.isPending, error: sell.error }
}
