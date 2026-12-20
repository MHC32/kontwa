import type pg from 'pg'
import type { Service } from './kitchen.js'
import { refundLineCents, taxCents } from './money.js'

export type Tax = { id: number; name: string; rate: number; included: boolean }
export type LineTax = Tax & { cents: number }

/** The taxes an item ("p") pays in the shop "sp", for the till. */
export const ITEM_TAXES = `(SELECT coalesce(json_agg(json_build_object('id', x.id, 'name', x.name, 'rate', x.rate, 'included', x.included, 'services', x.services) ORDER BY x.id), '[]')
  FROM product_taxes pt JOIN taxes x ON x.id = pt.tax_id AND x.archived_at IS NULL JOIN tax_stores ts ON ts.tax_id = x.id AND ts.store_id = sp.store_id
  WHERE pt.product_id = p.id)`

/** The taxes ticked in the form of an item ("p"), whatever the shop. */
export const TAX_IDS = `(SELECT coalesce(json_agg(pt.tax_id ORDER BY pt.tax_id), '[]') FROM product_taxes pt JOIN taxes x ON x.id = pt.tax_id AND x.archived_at IS NULL
  WHERE pt.product_id = p.id)`

/** The taxes of a whole ticket ("t"), one line each, for the bottom of the receipt. */
export const TICKET_TAXES = `(SELECT coalesce(json_agg(json_build_object('name', x.name, 'rate', x.rate, 'included', x.included, 'cents', x.cents) ORDER BY x.included DESC, x.name, x.rate), '[]')
  FROM (SELECT it.name, it.rate, it.included, sum(it.cents)::int AS cents FROM ticket_item_taxes it JOIN ticket_items ii ON ii.id = it.line_id
        WHERE ii.ticket_id = t.id GROUP BY it.name, it.rate, it.included) x)`

/** What each item pays in this shop, served this way. An item without any is not in the map. */
export async function taxesOf(db: pg.PoolClient, storeId: number, productIds: number[], service: Service): Promise<Map<number, Tax[]>> {
  const { rows } = await db.query<{ id: number; taxes: Array<Tax & { services: string[] }> }>(
    `SELECT p.id, ${ITEM_TAXES} AS taxes FROM products p JOIN store_products sp ON sp.product_id = p.id WHERE sp.store_id = $1 AND p.id = ANY($2::int[])`,
    [storeId, productIds],
  )
  const due = rows.map((r) => [r.id, r.taxes.filter((t) => service === null || t.services.includes(service))] as const)
  return new Map(due.filter(([, taxes]) => taxes.length))
}

/** The taxes of one line, on what the customer really pays for it: the discount is already off, the extras already in. */
export function lineTaxes(priceCents: number, taxes: Tax[] = []): LineTax[] {
  const included = taxes.reduce((sum, t) => sum + (t.included ? t.rate : 0), 0)
  return taxes.map((t) => ({ ...t, cents: taxCents(priceCents, t.rate, included) }))
}

/** The same taxes for what comes back. Counted from everything returned so far, so partial refunds add up to the cent. */
export function refundTaxes(taxes: LineTax[], line: { quantity: number; refundedQuantity: number }, quantity: number): LineTax[] {
  return taxes.map((t) => {
    const nothing = { paidCents: t.cents, quantity: line.quantity, refundedQuantity: 0, refundedCents: 0 }
    const refundedCents = refundLineCents(nothing, line.refundedQuantity)
    return { ...t, cents: refundLineCents({ ...nothing, refundedQuantity: line.refundedQuantity, refundedCents }, quantity) }
  })
}

export async function writeLineTaxes(db: pg.PoolClient, lineId: number, taxes: LineTax[]): Promise<void> {
  for (const t of taxes) {
    await db.query('INSERT INTO ticket_item_taxes (line_id, tax_id, name, rate, included, cents) VALUES ($1, $2, $3, $4, $5, $6)', [
      lineId,
      t.id,
      t.name,
      t.rate,
      t.included,
      t.cents,
    ])
  }
}

export const sumTaxes = (taxes: LineTax[], included: boolean) => taxes.reduce((sum, t) => sum + (t.included === included ? t.cents : 0), 0)

/** What was taken off ticket `t`, and why. */
export const TICKET_DISCOUNTS = `(SELECT coalesce(json_agg(json_build_object('id', d.discount_id, 'name', d.name, 'cents', d.cents) ORDER BY d.discount_id), '[]')
  FROM ticket_discounts d WHERE d.ticket_id = t.id)`
