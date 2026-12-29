import { router } from 'expo-router'
import { POINT_CENTS, saleItems, totals } from '../../../shared/basket'
import { ApiError, api } from './api'
import { useBasket } from './basket'
import { type Payment, usePaymentMethods, useSell } from './checkout'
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

/** A card's code, or what a customer's phone shows: the API says whose it is. */
export async function readHolder(value: string, session: string): Promise<Holder> {
  if (isPayCode(value)) return api<Holder>('/phone-taps', { method: 'POST', token: session, body: { code: value } })
  const card = await api<Omit<Holder, 'token' | 'usePoints'>>('/store-cards/lookup', { method: 'POST', token: session, body: { token: value } })
  return { ...card, token: value, usePoints: false }
}

/** The bill of the basket, what points already pay, and the one way to send the sale: every payment screen uses it. */
export function usePay() {
  const { lines, saleId, buyer, points, finish } = useBasket()
  const { start } = useSession()
  const methods = usePaymentMethods()
  const sell = useSell()
  const { total } = totals({ lines, discounts: [] })
  const method = (kind: string) => methods.data?.paymentMethods.find((m) => m.kind === kind)
  /** The points someone can spend here: one is one gourde, and the bill is never passed. */
  const spendable = (has: number) => (method('points') ? Math.max(0, Math.min(has, Math.floor(total / POINT_CENTS))) : 0)
  const used = spendable(points)

  const send = (
    payments: Payment[],
    onRefused: (error: Error) => void,
    who: { customerId?: number; points: number; customerToken?: string } = { customerId: buyer?.id, points: used, customerToken: buyer?.token },
  ) => {
    const pointsMethod = method('points')
    if (sell.isPending) return
    sell.mutate(
      {
        clientId: saleId,
        items: saleItems(lines),
        payments: [...(who.points && pointsMethod ? [{ methodId: pointsMethod.id, points: who.points }] : []), ...payments],
        ...(who.customerId && { customerId: who.customerId }),
        ...(who.points && who.customerToken && { customerToken: who.customerToken }),
      },
      {
        onSuccess: (sale) => {
          finish(sale)
          router.dismissTo('/vendeur')
          router.push('/vendeur/recu')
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
  return { total, used, left: total - used * POINT_CENTS, method, spendable, send, pending: sell.isPending }
}
