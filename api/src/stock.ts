import type pg from 'pg'

export type LockedProduct = {
  id: number
  name: string
  priceCents: number | null // in this shop
  costCents: number | null
  stock: number // in this shop
  trackStock: boolean
  soldBy: 'unit' | 'weight'
  available: boolean
  archived: boolean
}

/**
 * Reads items as one shop sells them, and holds them until the end of the transaction.
 * Always the item first, then its row in the shop, both in id order: everything that moves stock comes through here,
 * so two operations can wait for each other but never block each other for good.
 * `share` lets two shops sell the same item at once; `update` is for whoever changes the item itself (its cost).
 */
export async function lockProducts(
  db: pg.PoolClient,
  scope: { businessId: number; storeId: number },
  ids: number[],
  mode: 'share' | 'update' = 'share',
): Promise<Map<number, LockedProduct>> {
  const { rows: products } = await db.query<Omit<LockedProduct, 'stock' | 'available'>>(
    `SELECT id, name, price_cents AS "priceCents", cost_cents AS "costCents", track_stock AS "trackStock", sold_by AS "soldBy",
            archived_at IS NOT NULL AS archived
     FROM products WHERE business_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR ${mode === 'update' ? 'UPDATE' : 'SHARE'}`,
    [scope.businessId, ids],
  )
  const { rows: shelf } = await db.query<{ product_id: number; stock: number; price_cents: number | null; available: boolean }>(
    `SELECT product_id, stock::float AS stock, price_cents, available FROM store_products
     WHERE store_id = $1 AND product_id = ANY($2::int[]) ORDER BY product_id FOR UPDATE`,
    [scope.storeId, products.map((p) => p.id)],
  )
  const here = new Map(shelf.map((s) => [s.product_id, s]))
  return new Map(
    products.map((p) => {
      const { stock, price_cents, available } = here.get(p.id)!
      return [p.id, { ...p, stock, available, priceCents: price_cents ?? p.priceCents }]
    }),
  )
}

/** The only place that changes a stock. Does nothing for an item whose stock is not tracked. Returns what is left. */
export async function moveStock(db: pg.PoolClient, move: { storeId: number; productId: number; quantity: number }): Promise<number | null> {
  const { rows } = await db.query<{ stock: number }>(
    `UPDATE store_products sp SET stock = sp.stock + $3 FROM products p
     WHERE p.id = sp.product_id AND p.track_stock AND sp.store_id = $1 AND sp.product_id = $2 RETURNING sp.stock::float AS stock`,
    [move.storeId, move.productId, move.quantity],
  )
  return rows[0]?.stock ?? null
}
