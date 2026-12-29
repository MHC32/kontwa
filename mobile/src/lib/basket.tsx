import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from 'react'
import { type Line, lineKey, type Product, withItem } from '../../../shared/basket'
import { newClientId, type Sale } from './checkout'
import type { IntentStatus } from './mobile'

/** Who is buying, known from their card or their phone. */
/** `token`: their card or phone, read at the till. Their points are spent only with it. */
export type Buyer = { id: number; name: string; points: number; token: string }

/**
 * A share of the bill already taken (screen 19): cash handed over, or a MonCash request and how it stands.
 * `until`: when the till stops waiting for the customer. `transactionId`: MonCash's number, once paid.
 */
export type Part =
  | { kind: 'cash'; methodId: number; tenderedCents: number }
  | {
      kind: 'mobile'
      methodId: number
      intentId: number
      cents: number
      phone: string
      reference: string
      status: IntentStatus
      until: number
      transactionId?: string | null
    }
export type MobilePart = Extract<Part, { kind: 'mobile' }>

type BasketState = {
  lines: Line[]
  /** One more of an item at its shelf price. */
  add: (item: Product) => void
  /** A new quantity for a line; none takes it out. */
  change: (line: Line, quantity: number) => void
  clear: () => void
  /** One id per basket: a sale sent again after a lost answer finds the same ticket. */
  saleId: string
  buyer: Buyer | null
  /** The points the buyer pays with; the rest is paid another way. */
  points: number
  setBuyer: (buyer: Buyer | null, points?: number) => void
  /** What is already paid, or being paid, before the ticket: a MonCash payment is one of them, even alone. */
  parts: Part[]
  addPart: (part: Part) => void
  dropPart: (part: Part) => void
  /** What MonCash answered about one request. */
  settle: (intentId: number, status: IntentStatus, transactionId?: string | null) => void
  /** The id of a MonCash request: the same content keeps it, so a request sent again is asked once. */
  askId: (content: unknown) => string
  /** After a refusal or a cancel: asking again is another request. */
  renewAsk: () => void
  /** The sale just recorded, for the receipt screen; the basket starts again empty. */
  done: Sale | null
  finish: (sale: Sale) => void
}

const BasketContext = createContext<BasketState | null>(null)

/** The sale being made, shared by the shelf and the basket screens. It stays in memory: a closed app starts empty. */
export function BasketProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<Line[]>([])
  const [saleId, setSaleId] = useState(newClientId)
  const [buying, setBuying] = useState<{ buyer: Buyer | null; points: number }>({ buyer: null, points: 0 })
  const [done, setDone] = useState<Sale | null>(null)
  const [parts, setParts] = useState<Part[]>([])
  const asked = useRef({ content: '', id: '' })
  const value = useMemo<BasketState>(() => {
    const empty = () => {
      setLines([])
      setBuying({ buyer: null, points: 0 })
      setSaleId(newClientId())
      setParts([])
      asked.current = { content: '', id: '' }
    }
    const same = (a: Part, b: Part) => (a.kind === 'mobile' ? b.kind === 'mobile' && a.intentId === b.intentId : b.kind === 'cash')
    return {
      lines,
      saleId,
      ...buying,
      setBuyer: (buyer, points = 0) => setBuying({ buyer, points }),
      add: (item) => {
        setDone(null) // a new sale has begun
        setLines((now) => withItem(now, item, 1, item.priceCents ?? 0))
      },
      change: (line, quantity) =>
        setLines((now) =>
          quantity > 0 ? now.map((l) => (lineKey(l) === lineKey(line) ? { ...l, quantity } : l)) : now.filter((l) => lineKey(l) !== lineKey(line)),
        ),
      clear: empty,
      parts,
      // One cash part per ticket, as the API takes it; one part per MonCash request.
      addPart: (part) => setParts((now) => [...now.filter((p) => !same(p, part)), part]),
      dropPart: (part) => setParts((now) => now.filter((p) => !same(p, part))),
      settle: (intentId, status, transactionId = null) =>
        setParts((now) => {
          const moved = (p: Part) =>
            p.kind === 'mobile' && p.intentId === intentId && (p.status !== status || (p.transactionId ?? null) !== transactionId)
          // Nothing new: the same array, so a screen that reports each answer does not draw again for nothing.
          return now.some(moved) ? now.map((p) => (moved(p) ? { ...p, status, transactionId } : p)) : now
        }),
      askId: (content) => {
        const text = JSON.stringify(content)
        if (text !== asked.current.content) asked.current = { content: text, id: newClientId() }
        return asked.current.id
      },
      renewAsk: () => {
        asked.current = { content: '', id: '' }
      },
      done,
      finish: (sale) => {
        setDone(sale)
        empty()
      },
    }
  }, [lines, saleId, buying, done, parts])
  return <BasketContext.Provider value={value}>{children}</BasketContext.Provider>
}

export function useBasket(): BasketState {
  const basket = useContext(BasketContext)
  if (!basket) throw new Error('useBasket outside BasketProvider')
  return basket
}
