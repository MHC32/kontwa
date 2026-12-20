import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight } from '../auth.js'
import { cell, money, sendCsv } from '../csv.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { LINE_OPTIONS } from '../modifiers.js'
import { periodDays, TIMEZONE } from '../period.js'
import { TICKET_POINTS } from '../points.js'
import { TICKET_DISCOUNTS, TICKET_TAXES } from '../taxes.js'

// The back-office view of tickets: the whole store. The till's own list stays in tickets.ts.
export const storeTicketsRouter = Router()

const id = z.coerce.number().int().positive()
const filters = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  type: z.enum(['sale', 'refund', 'cancelled']).optional(),
  employeeId: id.optional(),
  methodId: id.optional(),
  search: z.string().trim().min(1).max(40).optional(), // part of the code printed on the receipt, or of an item's name
})
type Filters = z.infer<typeof filters>
const listQuery = filters.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})

const TYPE = `CASE WHEN t.status = 'cancelled' THEN 'cancelled' ELSE t.kind END`
/** What a ticket adds to the sales: a refund takes away, a cancelled sale counts for nothing. */
const NET = `CASE WHEN t.status = 'cancelled' THEN 0 WHEN t.kind = 'refund' THEN -t.total_cents ELSE t.total_cents END`
const DAY = `to_char(t.created_at AT TIME ZONE $8, 'YYYY-MM-DD')`

const WHERE = `t.store_id = $1
  AND ($2::date IS NULL OR t.created_at >= ($2::date)::timestamp AT TIME ZONE $8)
  AND ($3::date IS NULL OR t.created_at < ($3::date + 1)::timestamp AT TIME ZONE $8)
  AND ($4::text IS NULL OR ${TYPE} = $4)
  AND ($5::int IS NULL OR t.employee_id = $5)
  AND ($6::int IS NULL OR EXISTS (SELECT 1 FROM payments p WHERE p.ticket_id = t.id AND p.method_id = $6))
  AND ($7::text IS NULL OR t.code ILIKE $7 OR EXISTS (SELECT 1 FROM ticket_items i WHERE i.ticket_id = t.id AND i.name ILIKE $7))`

function whereParams(storeId: number, f: Filters) {
  if (!f.from !== !f.to) throw new HttpError(400, 'invalid_range', 'Donnez une date de début et une date de fin')
  if (f.from && f.to) periodDays(f.from, f.to)
  const pattern = f.search ? `%${f.search.replace(/[\\%_]/g, '\\$&')}%` : null
  return [storeId, f.from ?? null, f.to ?? null, f.type ?? null, f.employeeId ?? null, f.methodId ?? null, pattern, TIMEZONE]
}

const REFUNDED = `(SELECT coalesce(sum(r.total_cents), 0)::int FROM tickets r WHERE r.refund_of = t.id AND r.status = 'completed')`

storeTicketsRouter.get('/store/tickets', requireRight('tickets'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { page, limit, ...f } = listQuery.parse(req.query)
  const params = whereParams(storeId, f)
  // Numbered pages, so the screen can say "page 2 of 7". A sale made meanwhile pushes the list down by one line.
  const [tickets, totals] = await Promise.all([
    pool.query<{ day: string }>(
      `SELECT t.id, t.code, t.kind, t.status, t.total_cents AS "totalCents", t.created_at AS "createdAt", ${DAY} AS day,
              e.full_name AS "employeeName", ${REFUNDED} AS "refundedCents",
              ARRAY(SELECT p.method_name FROM payments p WHERE p.ticket_id = t.id ORDER BY p.id) AS methods,
              (SELECT coalesce(json_agg(json_build_object('name', i.name, 'quantity', i.quantity::float) ORDER BY i.product_id), '[]')
               FROM ticket_items i WHERE i.ticket_id = t.id) AS items
       FROM tickets t JOIN employees e ON e.id = t.employee_id
       WHERE ${WHERE} ORDER BY t.created_at DESC, t.id DESC LIMIT $9 OFFSET $10`,
      [...params, limit, (page - 1) * limit],
    ),
    // Every type, whichever is shown: the tabs announce what the others hold.
    pool.query<{ type: 'sale' | 'refund' | 'cancelled'; count: number; net: number }>(
      `SELECT ${TYPE} AS type, count(*)::int AS count, sum(${NET})::float AS net FROM tickets t WHERE ${WHERE} GROUP BY 1`,
      params.with(3, null),
    ),
  ])
  const shown = [...new Set(tickets.rows.map((t) => t.day))]
  // A day keeps its full total even when a page cuts it in two.
  const days = await pool.query(
    `SELECT ${DAY} AS day, count(*)::int AS count, sum(${NET})::float AS "netCents"
     FROM tickets t WHERE ${WHERE} AND ${DAY} = ANY($9) AND t.created_at >= ($10::date)::timestamp AT TIME ZONE $8
     GROUP BY 1 ORDER BY 1 DESC`,
    [...params, shown, shown.at(-1) ?? null],
  )
  const counts = { sale: 0, refund: 0, cancelled: 0 }
  for (const { type, count } of totals.rows) counts[type] = count
  res.json({
    tickets: tickets.rows,
    total: f.type ? counts[f.type] : counts.sale + counts.refund + counts.cancelled,
    counts,
    netCents: totals.rows.reduce((sum, t) => sum + t.net, 0),
    days: days.rows,
  })
})

storeTicketsRouter.get('/store/tickets.csv', requireRight('tickets'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const f = filters.required({ from: true, to: true }).parse(req.query)
  // ponytail: built in memory; stream it if a store ever has hundreds of thousands of tickets a year.
  const { rows } = await pool.query<{ code: string; day: string; time: string; type: string; employee: string; methods: string; total: number }>(
    `SELECT t.code, to_char(t.created_at AT TIME ZONE $8, 'YYYY-MM-DD') AS day, to_char(t.created_at AT TIME ZONE $8, 'HH24:MI') AS time,
            CASE WHEN t.status = 'cancelled' THEN 'Annulée' WHEN t.kind = 'refund' THEN 'Remboursement' ELSE 'Vente' END AS type,
            e.full_name AS employee,
            array_to_string(ARRAY(SELECT p.method_name FROM payments p WHERE p.ticket_id = t.id ORDER BY p.id), ' + ') AS methods,
            CASE WHEN t.kind = 'refund' THEN -t.total_cents ELSE t.total_cents END AS total
     FROM tickets t JOIN employees e ON e.id = t.employee_id
     WHERE ${WHERE} ORDER BY t.created_at, t.id`,
    whereParams(storeId, f),
  )
  sendCsv(
    res,
    `tickets-${f.from}-${f.to}.csv`,
    ['Code', 'Date', 'Heure', 'Type', 'Vendeur', 'Paiement', 'Total HTG'],
    rows.map((r) => [cell(r.code), r.day, r.time, r.type, cell(r.employee), cell(r.methods), money(r.total)]),
  )
})

// A seller opens the tickets they made themselves; the others need the right, as in the list.
storeTicketsRouter.get('/tickets/:id', async (req, res) => {
  const { storeId, employeeId, rights } = authOf(res.locals)
  const { rows } = await pool.query<{ employeeId: number }>(
    `SELECT t.id, t.code, t.kind, t.status, t.created_at AS "createdAt", t.total_cents AS "totalCents", t.rounding_cents AS "roundingCents",
            ${TICKET_TAXES} AS taxes, ${TICKET_POINTS} AS points,
            ${TICKET_DISCOUNTS} AS discounts, t.note, t.service, t.order_name AS "orderName", t.recorded_at AS "recordedAt",
            (SELECT json_build_object('id', cu.id, 'name', cu.full_name, 'phone', cu.phone) FROM customers cu WHERE cu.id = t.customer_id) AS customer,
            t.employee_id AS "employeeId", e.full_name AS "employeeName", ${REFUNDED} AS "refundedCents", ap.full_name AS "approvedByName",
            t.cancelled_at AS "cancelledAt", t.cancel_reason AS "cancelReason", c.full_name AS "cancelledByName", cap.full_name AS "cancelApprovedByName",
            (SELECT json_build_object('id', s.id, 'code', s.code) FROM tickets s WHERE s.id = t.refund_of) AS "refundOf",
            (SELECT coalesce(json_agg(json_build_object('id', r.id, 'code', r.code, 'createdAt', r.created_at, 'totalCents', r.total_cents)
                                      ORDER BY r.created_at, r.id), '[]')
             FROM tickets r WHERE r.refund_of = t.id) AS refunds,
            -- "refundable" guides the screen; POST /tickets/:id/refund checks it again under a lock.
            (SELECT coalesce(json_agg(json_build_object(
                      'lineId', i.id, 'productId', i.product_id, 'name', i.name, 'options', ${LINE_OPTIONS}, 'note', i.note, 'quantity', i.quantity::float, 'unitPriceCents', i.unit_price_cents,
                      'lineTotalCents', i.line_total_cents, 'discountCents', i.discount_cents, 'addedTaxes', (SELECT coalesce(json_agg(it.cents ORDER BY it.tax_id), '[]') FROM ticket_item_taxes it WHERE it.line_id = i.id AND NOT it.included), 'soldBy', p.sold_by,
                      'refundedCents', coalesce((SELECT sum(ri.line_total_cents) FROM ticket_items ri JOIN tickets r ON r.id = ri.ticket_id
                                                 WHERE r.refund_of = t.id AND r.status = 'completed' AND ri.sale_line_id = i.id), 0)::int,
                      'refundable', CASE WHEN t.kind = 'sale' AND t.status = 'completed' THEN
                        (i.quantity - coalesce((SELECT sum(ri.quantity) FROM ticket_items ri JOIN tickets r ON r.id = ri.ticket_id
                                                WHERE r.refund_of = t.id AND r.status = 'completed' AND ri.sale_line_id = i.id), 0))::float
                        ELSE 0 END) ORDER BY i.product_id, i.id), '[]')
             FROM ticket_items i JOIN products p ON p.id = i.product_id WHERE i.ticket_id = t.id) AS items,
            (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.method_name, 'kind', p.kind, 'amountCents', p.amount_cents,
                                                        'tenderedCents', p.tendered_cents, 'changeCents', p.change_cents) ORDER BY p.id), '[]')
             FROM payments p WHERE p.ticket_id = t.id) AS payments,
            -- What a refund sends back to the store card before anything else.
            coalesce((SELECT sum(CASE WHEN p.ticket_id = t.id THEN p.amount_cents ELSE -p.amount_cents END)::int
                      FROM payments p JOIN tickets pt ON pt.id = p.ticket_id
                      WHERE p.card_id IS NOT NULL AND t.kind = 'sale' AND (pt.id = t.id OR pt.refund_of = t.id)), 0) AS "cardRefundableCents",
            coalesce((SELECT sum(CASE WHEN p.ticket_id = t.id THEN p.amount_cents ELSE -p.amount_cents END)::int
                      FROM payments p JOIN tickets pt ON pt.id = p.ticket_id
                      WHERE p.kind = 'points' AND t.kind = 'sale' AND (pt.id = t.id OR pt.refund_of = t.id)), 0) AS "pointsRefundableCents"
     FROM tickets t JOIN employees e ON e.id = t.employee_id LEFT JOIN employees c ON c.id = t.cancelled_by
          LEFT JOIN employees ap ON ap.id = t.approved_by LEFT JOIN employees cap ON cap.id = t.cancel_approved_by
     WHERE t.id = $1 AND t.store_id = $2`,
    [id.parse(req.params.id), storeId],
  )
  if (!rows[0]) throw new HttpError(404, 'ticket_not_found', 'Ticket introuvable')
  if (rows[0].employeeId !== employeeId && !rights.includes('tickets')) throw new HttpError(403, 'forbidden', 'Droits insuffisants')
  res.json(rows[0])
})
