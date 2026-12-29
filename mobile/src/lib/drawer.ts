import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useRef } from 'react'
import { formatAmount, formatTime } from '../../../shared/money'
import { ApiError, api } from './api'
import { newClientId } from './checkout'
import { openDrawer } from './printer'
import type { DrawerMoment } from './saved'
import { useSession } from './session'

// The drawer: the cash a seller opens with a float and counts at the end. Not the PIN `shift` of the session.

/** What a seller sees of an open drawer: never what it expects, or anyone would write that number when counting. */
export type Drawer = { id: number; openedAt: string; floatCents: number; saleCount: number }
/** A closed drawer, or any drawer read by a manager. */
export type ClosedDrawer = Drawer & {
  closedAt: string | null
  expectedCents: number
  countedCents: number | null
  gapCents: number | null // negative when money is missing
  cash: { salesCents: number; refundsCents: number; cancelledCents: number; cardsCents: number; paidInCents: number; paidOutCents: number }
}
export type Current = { required: boolean; shift: Drawer | null }

/** "08:02" → "8 h 02", the way the time is said at the counter. */
export const spoken = (iso: string) => {
  const [hours = '', minutes = ''] = formatTime(iso).match(/\d+/g) ?? []
  return `${Number(hours)} h ${minutes}`
}

/** One key of the pad: whole gourdes, at most 9 999 999. */
export const typed = (gourdes: number, key: string) => (key === 'del' ? Math.floor(gourdes / 10) : Math.min(9_999_999, Number(`${gourdes}${key}`)))

// Keyed by the session token: the next seller never sees the last one's drawer or rights.
export const drawerKey = (token: string | undefined) => ['drawer', token]

export function useDrawer() {
  const token = useSession().shift?.token
  return useQuery({ queryKey: drawerKey(token), queryFn: () => api<Current>('/shifts/current', { token }), enabled: !!token })
}

/** Where "Encaisser" leads: a shop that asks for a drawer opens it before taking any money. */
export function usePayRoute() {
  const data = useDrawer().data
  return data?.required && !data.shift ? ('/vendeur/ouvrir' as const) : ('/vendeur/encaisser' as const)
}

export function useRights() {
  const token = useSession().shift?.token
  return useQuery({ queryKey: ['rights', token], queryFn: () => api<{ rights: string[] }>('/me', { token }), enabled: !!token })
}

/** The same content sent again keeps its id: a lost answer never opens or moves twice. */
export function useSendOnce() {
  const last = useRef({ content: '', id: '' })
  return (content: unknown) => {
    const text = JSON.stringify(content)
    if (text !== last.current.content) last.current = { content: text, id: newClientId() }
    return last.current.id
  }
}

/**
 * Sends one change of the drawer. An expired session goes back to the PIN, as a sale does.
 * Once the API has it, the drawer opens by itself if the printer's settings ask for it at this `moment`.
 */
export function useDrawerChange<Body, Answer>(path: string, moment: DrawerMoment) {
  const { shift, start } = useSession()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Body) => api<Answer>(path, { method: 'POST', body, token: shift?.token }),
    // Here and not in a screen: it runs once per change written, even when the screen has already moved on.
    onSuccess: () => void openDrawer(moment),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) {
        start(null)
        router.replace('/vendeur/pin')
      }
    },
    // Not awaited: the screen moves on without waiting for the drawer to be read again.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['drawer'] })
    },
  })
}

type Sum = { label: string; value: string; kind?: 'k' | 'gap' }
const signed = (cents: number) => (cents > 0 ? `+${formatAmount(cents)}` : formatAmount(cents))

/** The closed drawer line by line, on screen and on paper. A line that is always zero elsewhere is left out. */
export function drawerSums(d: ClosedDrawer, firstName: string): Sum[] {
  const { salesCents, refundsCents, cancelledCents, cardsCents, paidInCents, paidOutCents } = d.cash
  const sometimes = (label: string, cents: number) => (cents ? [{ label, value: signed(cents) }] : [])
  return [
    { label: 'Fond de caisse', value: formatAmount(d.floatCents) },
    { label: 'Ventes en espèces', value: formatAmount(salesCents) },
    ...sometimes('Remboursements', -refundsCents),
    ...sometimes('Ventes annulées', -cancelledCents),
    ...sometimes('Cartes du magasin', cardsCents),
    { label: 'Entrées', value: signed(paidInCents) },
    { label: 'Sorties', value: signed(0 - paidOutCents) }, // never −0,00
    { label: 'Attendu', value: formatAmount(d.expectedCents), kind: 'k' },
    { label: `Compté par ${firstName}`, value: formatAmount(d.countedCents ?? 0), kind: 'k' },
    { label: 'Écart', value: signed(d.gapCents ?? 0), kind: 'gap' },
  ]
}
