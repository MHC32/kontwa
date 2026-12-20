import type pg from 'pg'
import { HttpError } from './http.js'

export const POINT_CENTS = 100 // one point is worth one gourde

/** What a sale earns: a share of the money really paid. Whole points, rounded down. */
export const pointsFor = (paidCents: number, rate: number) => Math.floor((Math.max(0, paidCents) * rate) / 10_000 / POINT_CENTS)

/** Of `earned` points, how many are kept once only `leftCents` of the `paidCents` remain paid. */
export const pointsKept = (earned: number, leftCents: number, paidCents: number) =>
  paidCents > 0 ? Math.floor((earned * Math.max(0, leftCents)) / paidCents) : 0

type Movement = { customerId: number; points: number; storeId: number; employeeId: number } & (
  | { kind: 'earned' | 'spent' | 'refund' | 'cancel'; ticketId: number }
  | { kind: 'adjust'; reason: string }
)

/** The only place that changes a balance: the balance and its movement are written together. */
export async function movePoints(db: pg.PoolClient, move: Movement): Promise<void> {
  if (move.points === 0) return
  // One statement, so two tills at once cannot both spend the same points.
  // Points taken back may go below zero: the customer returned goods whose points are already spent.
  const { rows } = await db.query<{ points: number }>(
    `UPDATE customers SET points = points + $2 WHERE id = $1 AND ($3 NOT IN ('spent', 'adjust') OR $2 > 0 OR points + $2 >= 0) RETURNING points`,
    [move.customerId, move.points, move.kind],
  )
  if (!rows[0]) throw new HttpError(422, 'points_insufficient', 'Ce client n’a pas assez de points')
  await db.query(
    `INSERT INTO point_movements (customer_id, kind, points, balance_after, store_id, employee_id, ticket_id, reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      move.customerId,
      move.kind,
      move.points,
      rows[0].points,
      move.storeId,
      move.employeeId,
      'ticketId' in move ? move.ticketId : null,
      'reason' in move ? move.reason : null,
    ],
  )
}

/** For a receipt: what this ticket gave, and what the customer had right after it. Null when no point moved. */
export const TICKET_POINTS = `(SELECT json_build_object('earned', CASE WHEN t.kind = 'sale' THEN t.points_earned ELSE -t.points_earned END, 'balance', m.balance_after)
  FROM point_movements m WHERE m.ticket_id = t.id AND m.kind <> 'cancel' ORDER BY m.id DESC LIMIT 1)`
