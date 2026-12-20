import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight } from '../auth.js'
import { pool } from '../db/pool.js'
import { DAY_MS, dayMs, periodDays, TIMEZONE } from '../period.js'
import { LOW_STOCK } from './catalog.js'
import { reportScope, storeIds } from './sales-reports.js'

export const reportsRouter = Router()

const periodQuery = z.object({ from: z.iso.date(), to: z.iso.date() })
const summaryQuery = reportScope.extend(periodQuery.shape)

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// The period bounds, as calendar days in Haiti, inclusive on both ends. $2 = from, $3 = to, $4 = time zone.
const IN_PERIOD = `t.created_at >= ($2::date)::timestamp AT TIME ZONE $4 AND t.created_at < ($3::date + 1)::timestamp AT TIME ZONE $4`
// $1 = shops, $5 = seller or NULL. A refund counts against the person who made the sale.
const SOLD_IN = `t.store_id = ANY($1::int[]) AND ${IN_PERIOD}
  AND ($5::int IS NULL OR coalesce((SELECT o.employee_id FROM tickets o WHERE o.id = t.refund_of), t.employee_id) = $5)`
// Every figure leaves out the taxes added on top of the prices: the customer pays them, the shop does not earn them.
// A refund ticket counts against the money: +1 for a sale, -1 for a refund.
const SIGN = `CASE WHEN t.kind = 'sale' THEN 1 ELSE -1 END`

/** Sales, refunds, cost and profit for one period. */
async function totals(shops: number[], employeeId: number | null, from: string, to: string) {
  const { rows } = await pool.query<Record<string, string>>(
    `WITH t AS (SELECT * FROM tickets t WHERE ${SOLD_IN}),
          done AS (SELECT * FROM t WHERE status = 'completed'),
          lines AS (
            SELECT CASE WHEN done.kind = 'sale' THEN 1 ELSE -1 END AS sign, i.*
            FROM ticket_items i JOIN done ON done.id = i.ticket_id
          )
     SELECT
       (SELECT count(*) FROM done WHERE kind = 'sale') AS sales,
       (SELECT count(*) FROM done WHERE kind = 'refund') AS refunds,
       (SELECT count(*) FROM t WHERE kind = 'sale' AND status = 'cancelled') AS cancelled,
       (SELECT coalesce(sum(total_cents - added_tax_cents), 0) FROM done WHERE kind = 'sale') AS gross,
       (SELECT coalesce(sum(total_cents - added_tax_cents), 0) FROM done WHERE kind = 'refund') AS refunded,
       -- Cost was copied on each line at the time of the sale: a later price change does not rewrite the past.
       (SELECT coalesce(sum(sign * round(cost_cents * quantity)), 0) FROM lines WHERE cost_cents IS NOT NULL) AS cost,
       (SELECT coalesce(sum(sign * line_total_cents), 0) FROM lines WHERE cost_cents IS NULL) AS uncosted,
       (SELECT coalesce(sum(sign * included_tax_cents) FILTER (WHERE cost_cents IS NOT NULL), 0) FROM lines) AS owed,
       (SELECT coalesce(sum(sign * (included_tax_cents + added_tax_cents)), 0) FROM lines) AS taxes`,
    [shops, from, to, TIMEZONE, employeeId],
  )
  const r = rows[0]!
  const [saleCount, grossCents, refundedCents, costCents, uncostedCents] = [r.sales, r.gross, r.refunded, r.cost, r.uncosted].map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ]
  const netCents = grossCents - refundedCents
  return {
    from,
    to,
    grossCents,
    refundedCents,
    netCents,
    costCents,
    // Profit only on lines whose cost is known; uncostedCents says how much of the sales it leaves out.
    // A tax inside the price was collected for the State: it is not earned.
    profitCents: netCents - uncostedCents - costCents - Number(r.owed),
    taxCents: Number(r.taxes), // inside the prices and on top of them
    uncostedCents,
    saleCount,
    refundCount: Number(r.refunds),
    cancelledCount: Number(r.cancelled),
    averageSaleCents: saleCount ? Math.round(grossCents / saleCount) : 0,
  }
}

// The owner's dashboard: one call, every figure for the period and the one before it. What to order stays the shop's, whoever sells.
reportsRouter.get('/reports/summary', requireRight('reports'), async (req, res) => {
  const { from, to, store, employeeId = null } = summaryQuery.parse(req.query)
  const days = periodDays(from, to)
  const shops = await storeIds(authOf(res.locals), store)
  const params = [shops, from, to, TIMEZONE, employeeId]

  const [current, previous, payments, series, topProducts, stockAlerts] = await Promise.all([
    totals(shops, employeeId, from, to),
    totals(shops, employeeId, toDay(dayMs(from) - days * DAY_MS), toDay(dayMs(from) - DAY_MS)),
    pool.query(
      `SELECT min(m.id) AS "methodId", m.name, m.kind,
              sum(${SIGN} * p.amount_cents)::int AS "amountCents",
              (count(*) FILTER (WHERE t.kind = 'sale'))::int AS count
       FROM payments p JOIN tickets t ON t.id = p.ticket_id JOIN payment_methods m ON m.id = p.method_id
       WHERE t.status = 'completed' AND p.status = 'accepted' AND ${SOLD_IN}
       GROUP BY m.kind, m.name ORDER BY "amountCents" DESC, 1`,
      params,
    ),
    days === 1
      ? pool.query(
          `SELECT lpad(h::text, 2, '0') AS label, coalesce(sum(${SIGN} * (t.total_cents - t.added_tax_cents)), 0)::int AS "netCents"
           FROM generate_series(0, 23) h
           LEFT JOIN tickets t ON t.status = 'completed' AND ${SOLD_IN}
             AND extract(hour FROM t.created_at AT TIME ZONE $4) = h
           GROUP BY h ORDER BY h`,
          params,
        )
      : pool.query(
          `SELECT to_char(d, 'YYYY-MM-DD') AS label, coalesce(sum(${SIGN} * (t.total_cents - t.added_tax_cents)), 0)::int AS "netCents"
           FROM generate_series($2::date, $3::date, interval '1 day') d
           LEFT JOIN tickets t ON t.status = 'completed' AND ${SOLD_IN}
             AND (t.created_at AT TIME ZONE $4)::date = d::date
           GROUP BY d ORDER BY d`,
          params,
        ),
    pool.query(
      `SELECT i.product_id AS "productId", p.name, p.photo_id AS "photoId", sum(${SIGN} * i.quantity)::float AS quantity,
              sum(${SIGN} * i.line_total_cents)::int AS "netCents"
       FROM ticket_items i JOIN tickets t ON t.id = i.ticket_id JOIN products p ON p.id = i.product_id
       WHERE t.status = 'completed' AND ${SOLD_IN}
       GROUP BY i.product_id, p.name, p.photo_id ORDER BY "netCents" DESC, p.name LIMIT 5`,
      params,
    ),
    pool.query(
      `SELECT p.id AS "productId", p.name, stock::float AS stock, low_stock_at::float AS "lowStockAt", photo_id AS "photoId", s.id AS "storeId", s.name AS "storeName"
       FROM products p JOIN store_products sp ON sp.product_id = p.id JOIN stores s ON s.id = sp.store_id
       WHERE sp.store_id = ANY($1::int[]) AND ${LOW_STOCK}
       ORDER BY stock - coalesce(low_stock_at, 0), p.name LIMIT 10`,
      [shops],
    ),
  ])

  res.json({
    current,
    previous,
    payments: payments.rows,
    series: { granularity: days === 1 ? 'hour' : 'day', points: series.rows },
    topProducts: topProducts.rows,
    stockAlerts: stockAlerts.rows,
  })
})

// Who sold what. Same rule as the seller's own report: a refund counts against the person who made the sale.
reportsRouter.get('/reports/employees', requireRight('reports'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { from, to } = periodQuery.parse(req.query)
  periodDays(from, to)
  const { rows } = await pool.query(
    `SELECT coalesce(s.employee_id, t.employee_id) AS "employeeId", (count(*) FILTER (WHERE t.kind = 'sale'))::int AS "saleCount",
            sum(${SIGN} * (t.total_cents - t.added_tax_cents))::float AS "netCents"
     FROM tickets t LEFT JOIN tickets s ON s.id = t.refund_of
     WHERE t.store_id = $1 AND t.status = 'completed' AND ${IN_PERIOD}
     GROUP BY 1 ORDER BY "netCents" DESC, 1`,
    [storeId, from, to, TIMEZONE],
  )
  res.json({ employees: rows })
})
