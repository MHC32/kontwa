import type pg from 'pg'
import { HttpError } from './http.js'

// Every cash movement names the drawer it touches, in its own transaction, holding the shift FOR SHARE.
// Closing takes it FOR UPDATE: it waits for the sales being written, and none can slip in afterwards.

/** The drawer of the person selling. Shops that ask for a shift refuse the sale without one. */
export async function sellingShift(db: pg.PoolClient, storeId: number, employeeId: number, offline = false): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>('SELECT id FROM shifts WHERE store_id = $1 AND employee_id = $2 AND closed_at IS NULL FOR SHARE', [
    storeId,
    employeeId,
  ])
  if (rows[0]) return rows[0].id
  if (offline) return null // the drawer was closed before the sale could be sent
  const store = await db.query<{ shift_required: boolean }>('SELECT shift_required FROM stores WHERE id = $1', [storeId])
  if (store.rows[0]?.shift_required) throw new HttpError(409, 'shift_required', 'Ouvrez votre caisse avant de vendre')
  return null
}

/** Where money goes back from: the drawer that took it, if still open; otherwise the one of the person giving it back. */
export async function returningShift(db: pg.PoolClient, storeId: number, employeeId: number, takenBy: number | null): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM shifts WHERE store_id = $1 AND closed_at IS NULL AND (id = $3 OR employee_id = $2)
     ORDER BY (id = $3) DESC NULLS LAST LIMIT 1 FOR SHARE`,
    [storeId, employeeId, takenBy],
  )
  return rows[0]?.id ?? null
}

/**
 * The cash of shift `s`, line by line. A cancelled sale stays in `sales` and goes out in `cancelled`, perhaps from
 * another drawer: a closed shift never changes.
 */
export const SHIFT_CASH = `LATERAL (
  SELECT
    coalesce((SELECT sum(p.amount_cents) FROM tickets t JOIN payments p ON p.ticket_id = t.id
              WHERE t.shift_id = s.id AND t.kind = 'sale' AND p.kind = 'cash'), 0)::int AS sales,
    coalesce((SELECT sum(p.amount_cents) FROM tickets t JOIN payments p ON p.ticket_id = t.id
              WHERE t.shift_id = s.id AND t.kind = 'refund' AND p.kind = 'cash'), 0)::int AS refunds,
    coalesce((SELECT sum(p.amount_cents) FROM tickets t JOIN payments p ON p.ticket_id = t.id
              WHERE t.cancel_shift_id = s.id AND p.kind = 'cash'), 0)::int AS cancelled,
    coalesce((SELECT sum(m.amount_cents) FROM store_card_movements m LEFT JOIN store_card_movements r ON r.id = m.reverses_id
              JOIN payment_methods pm ON pm.id = coalesce(m.method_id, r.method_id)
              WHERE m.shift_id = s.id AND pm.kind = 'cash'), 0)::int AS cards,
    coalesce((SELECT sum(amount_cents) FROM shift_movements WHERE shift_id = s.id AND amount_cents > 0), 0)::int AS paid_in,
    coalesce((SELECT -sum(amount_cents) FROM shift_movements WHERE shift_id = s.id AND amount_cents < 0), 0)::int AS paid_out
) c`
export const SHIFT_EXPECTED = '(s.float_cents + c.sales - c.refunds - c.cancelled + c.cards + c.paid_in - c.paid_out)'
