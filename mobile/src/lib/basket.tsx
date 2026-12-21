import { createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { type Line, lineKey, type Product, withItem } from '../../../shared/basket'
import type { Sale } from './checkout'

type BasketState = {
  lines: Line[]
  /** One more of an item at its shelf price. */
  add: (item: Product) => void
  /** A new quantity for a line; none takes it out. */
  change: (line: Line, quantity: number) => void
  clear: () => void
  /** The sale just recorded, for the receipt screen; the basket starts again empty. */
  done: Sale | null
  finish: (sale: Sale) => void
}

const BasketContext = createContext<BasketState | null>(null)

/** The sale being made, shared by the shelf and the basket screens. It stays in memory: a closed app starts empty. */
export function BasketProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<Line[]>([])
  const [done, setDone] = useState<Sale | null>(null)
  const value = useMemo<BasketState>(
    () => ({
      lines,
      add: (item) => {
        setDone(null) // a new sale has begun
        setLines((now) => withItem(now, item, 1, item.priceCents ?? 0))
      },
      change: (line, quantity) =>
        setLines((now) =>
          quantity > 0 ? now.map((l) => (lineKey(l) === lineKey(line) ? { ...l, quantity } : l)) : now.filter((l) => lineKey(l) !== lineKey(line)),
        ),
      clear: () => setLines([]),
      done,
      finish: (sale) => {
        setDone(sale)
        setLines([])
      },
    }),
    [lines, done],
  )
  return <BasketContext.Provider value={value}>{children}</BasketContext.Provider>
}

export function useBasket(): BasketState {
  const basket = useContext(BasketContext)
  if (!basket) throw new Error('useBasket outside BasketProvider')
  return basket
}
