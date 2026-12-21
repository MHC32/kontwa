import type pg from 'pg'
import { z } from 'zod'
import { HttpError } from './http.js'
import { notify } from './notifications.js'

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

export type StockReason =
  | 'initial'
  | 'sale'
  | 'refund'
  | 'cancel'
  | 'receipt'
  | 'loss'
  | 'breakage'
  | 'count'
  | 'production'
  | 'transfer_out'
  | 'transfer_in'
  | 'transfer_cancel'

type StockMove = {
  storeId: number
  productId: number
  quantity: number // signed: what comes in is positive
  reason: StockReason
  employeeId: number
  note?: string | null | undefined
  clientId?: string | undefined
  ticketId?: number
  transferId?: number
  countId?: number
  receiptId?: number
}

/**
 * The only place that changes a stock: the shelf and the line that explains it are written by one statement,
 * so the sum of the movements is always the stock. Does nothing for an item whose stock is not tracked.
 * Returns what is left.
 */
export async function moveStock(db: pg.PoolClient, move: StockMove): Promise<number | null> {
  if (move.quantity === 0) return null
  const { rows } = await db.query<{ stock: number; level: number; available: boolean; name: string }>(
    `WITH shelf AS (
       UPDATE store_products sp SET stock = sp.stock + $3 FROM products p
       WHERE p.id = sp.product_id AND p.track_stock AND sp.store_id = $1 AND sp.product_id = $2
       RETURNING sp.store_id, sp.product_id, sp.stock, coalesce(sp.low_stock_at, 0) AS level, sp.available, p.name
     ), moved AS (
       INSERT INTO stock_movements (store_id, product_id, quantity, stock_after, reason, employee_id, note, client_id, ticket_id, transfer_id, count_id, receipt_id)
       SELECT store_id, product_id, $3, stock, $4, $5, $6, $7, $8, $9, $10, $11 FROM shelf
       RETURNING stock_after
     )
     SELECT m.stock_after::float AS stock, s.level::float AS level, s.available, s.name FROM moved m, shelf s`,
    [
      move.storeId,
      move.productId,
      move.quantity,
      move.reason,
      move.employeeId,
      move.note || null,
      move.clientId ?? null,
      move.ticketId ?? null,
      move.transferId ?? null,
      move.countId ?? null,
      move.receiptId ?? null,
    ],
  )
  const row = rows[0]
  if (!row) return null
  // Said once, when the line is crossed: every later sale of an item already low would only repeat it.
  const before = row.stock - move.quantity
  if (row.available && before > row.level && row.stock <= row.level) {
    const left = row.stock <= 0 ? 'épuisé' : `plus que ${row.stock.toLocaleString('fr-HT', { maximumFractionDigits: 3 })} en stock`
    await notify(db, { storeId: move.storeId, kind: 'low_stock', text: `${row.name} : ${left}`, minRole: 'seller' })
  }
  return row.stock
}

/** How much of these items the business owns: every shop, and the goods travelling between two of them. */
export async function ownedEverywhere(db: pg.PoolClient, productIds: number[]): Promise<Map<number, number>> {
  const { rows } = await db.query<{ product_id: number; quantity: number }>(
    `SELECT sp.product_id, (sum(sp.stock) + coalesce((SELECT sum(ti.quantity) FROM stock_transfer_items ti JOIN stock_transfers t ON t.id = ti.transfer_id
                                                      WHERE t.status = 'sent' AND ti.product_id = sp.product_id), 0))::float AS quantity
     FROM store_products sp WHERE sp.product_id = ANY($1::int[]) GROUP BY sp.product_id`,
    [productIds],
  )
  return new Map(rows.map((r) => [r.product_id, r.quantity]))
}

const threeDecimals = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6
/** A quantity typed on a screen: units, or kilos to the gram. */
export const quantitySchema = z.number().nonnegative().max(1_000_000).refine(threeDecimals, 'At most 3 decimals')
export const noteSchema = z.string().trim().max(200).optional()

/** Refuses an item that is unknown, not tracked, or counted by the unit with a decimal quantity. */
export function assertCountable(item: LockedProduct | undefined, quantity: number): LockedProduct {
  if (!item) throw new HttpError(404, 'product_not_found', 'Article introuvable')
  if (!item.trackStock) throw new HttpError(422, 'stock_not_tracked', `Le stock de ${item.name} n’est pas suivi`)
  if (item.soldBy === 'unit' && !Number.isInteger(quantity)) throw new HttpError(422, 'quantity_not_whole', `${item.name} se compte à l’unité`)
  return item
}
