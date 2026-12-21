import { createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { type Line, lineKey, type Product, withItem } from '../../../shared/basket'

type BasketState = {
  lines: Line[]
  /** One more of an item at its shelf price. */
  add: (item: Product) => void
  /** A new quantity for a line; none takes it out. */
  change: (line: Line, quantity: number) => void
  clear: () => void
}

const BasketContext = createContext<BasketState | null>(null)

/** The sale being made, shared by the shelf and the basket screens. It stays in memory: a closed app starts empty. */
export function BasketProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<Line[]>([])
  const value = useMemo<BasketState>(
    () => ({
      lines,
      add: (item) => setLines((now) => withItem(now, item, 1, item.priceCents ?? 0)),
      change: (line, quantity) =>
        setLines((now) =>
          quantity > 0 ? now.map((l) => (lineKey(l) === lineKey(line) ? { ...l, quantity } : l)) : now.filter((l) => lineKey(l) !== lineKey(line)),
        ),
      clear: () => setLines([]),
    }),
    [lines],
  )
  return <BasketContext.Provider value={value}>{children}</BasketContext.Provider>
}

export function useBasket(): BasketState {
  const basket = useContext(BasketContext)
  if (!basket) throw new Error('useBasket outside BasketProvider')
  return basket
}
