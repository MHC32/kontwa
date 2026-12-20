import type pg from 'pg'
import { z } from 'zod'
import { lineKey } from './lines.js'

/** How an order is served. NULL in a shop, where the question makes no sense. */
export const SERVICES = ['here', 'takeaway', 'delivery'] as const
export const serviceSchema = z.enum(SERVICES).nullable().default(null)
export type Service = z.infer<typeof serviceSchema>

type OrderLine = { productId: number; quantity: number; optionIds: number[]; note: string }
export type Order = { openTicketId: number | null; name: string; service: Service; note: string | null }

/** What was ordered before, what is now: the difference, below zero for what is no longer wanted. */
export function changesBetween(before: OrderLine[], now: OrderLine[]): OrderLine[] {
  const left = new Map(before.map((l) => [lineKey(l), l]))
  const changes = now.map((l) => {
    const old = left.get(lineKey(l))
    left.delete(lineKey(l))
    return { ...l, quantity: round(l.quantity - (old?.quantity ?? 0)) }
  })
  return [...changes, ...[...left.values()].map((l) => ({ ...l, quantity: -l.quantity }))].filter((l) => l.quantity !== 0)
}
const round = (quantity: number) => Math.round(quantity * 1000) / 1000 // 0.3 - 0.1 is not 0.2 for a computer

/** One slip per station. Nothing happens in a shop without a kitchen, nor for an item that no station makes. */
export async function sendToKitchen(db: pg.PoolClient, me: { storeId: number; employeeId: number }, order: Order, lines: OrderLine[]): Promise<void> {
  if (!lines.length) return
  // ponytail: an item made of others goes where its own category goes, not each part to its station.
  const { rows: made } = await db.query<{ id: number; name: string; stationId: number }>(
    `SELECT p.id, p.name, c.station_id AS "stationId" FROM products p JOIN station_categories c ON c.category_id = p.category_id
     JOIN stores s ON s.id = c.store_id WHERE s.id = $1 AND s.restaurant AND p.id = ANY($2::int[])`,
    [me.storeId, lines.map((l) => l.productId)],
  )
  if (!made.length) return
  const { rows: options } = await db.query<{ id: number; name: string }>('SELECT id, name FROM modifier_options WHERE id = ANY($1::int[])', [
    lines.flatMap((l) => l.optionIds),
  ])
  const optionName = new Map(options.map((o) => [o.id, o.name]))
  const byId = new Map(made.map((m) => [m.id, m]))
  for (const [stationId, theirs] of Map.groupBy(lines, (l) => byId.get(l.productId)?.stationId)) {
    if (stationId === undefined) continue
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO kitchen_orders (store_id, station_id, open_ticket_id, name, service, note, employee_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [me.storeId, stationId, order.openTicketId, order.name, order.service, order.note, me.employeeId],
    )
    for (const l of theirs) {
      await db.query('INSERT INTO kitchen_lines (order_id, name, options, note, quantity) VALUES ($1, $2, $3, $4, $5)', [
        rows[0]!.id,
        byId.get(l.productId)!.name,
        l.optionIds.flatMap((id) => optionName.get(id) ?? []),
        l.note || null,
        l.quantity,
      ])
    }
  }
}
