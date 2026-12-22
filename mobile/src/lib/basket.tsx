import { createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { type Line, lineKey, type Product, withItem } from '../../../shared/basket'
import { newClientId, type Sale } from './checkout'

/** Who is buying, known from their card or their phone. */
/** `token`: their card or phone, read at the till. Their points are spent only with it. */
export type Buyer = { id: number; name: string; points: number; token: string }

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
  const value = useMemo<BasketState>(() => {
    const empty = () => {
      setLines([])
      setBuying({ buyer: null, points: 0 })
      setSaleId(newClientId())
    }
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
      done,
      finish: (sale) => {
        setDone(sale)
        empty()
      },
    }
  }, [lines, saleId, buying, done])
  return <BasketContext.Provider value={value}>{children}</BasketContext.Provider>
}

export function useBasket(): BasketState {
  const basket = useContext(BasketContext)
  if (!basket) throw new Error('useBasket outside BasketProvider')
  return basket
}
