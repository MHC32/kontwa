import { Router } from 'express'
import { z } from 'zod'
import { type Auth, authOf, requireRole } from '../auth.js'
import { cell, money, sendCsv } from '../csv.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { periodDays, TIMEZONE } from '../period.js'
import { computeReport } from '../report.js'
import { MY_STORES } from './stores.js'

// One question, "what did we sell?", cut in different ways. Every cut has the same filters, and adds up to the same total.
export const salesReportsRouter = Router()

const CUTS = {
  item: { key: 'l.product_id', name: 'p.name', sort: '"netCents" DESC, name' },
  category: { key: 'p.category_id', name: `coalesce(c.name, 'Sans catégorie')`, sort: '"netCents" DESC, name' },
  employee: { key: 'l.employee_id', name: 'e.full_name', sort: '"netCents" DESC, name' },
  customer: { key: 'l.customer_id', name: `coalesce(cu.full_name, 'Sans client')`, sort: '"netCents" DESC, name' },
  store: { key: 'l.store_id', name: 'st.name', sort: '"netCents" DESC, name' },
  day: { key: 'l.day', name: 'l.day', sort: 'key DESC' },
  hour: { key: 'l.hour', name: 'l.hour', sort: 'key' },
} as const
const TITLES = {
  item: 'Article',
  category: 'Catégorie',
  employee: 'Vendeur',
  customer: 'Client',
  store: 'Magasin',
  day: 'Jour',
  hour: 'Heure',
  payment: 'Paiement',
}

const reportQuery = z.object({
  by: z.enum(['item', 'category', 'employee', 'customer', 'store', 'day', 'hour', 'payment']),
  from: z.iso.date(),
  to: z.iso.date(),
  // Nothing: the open shop. Another shop, or all of them, among those this person works in.
  store: z.union([z.literal('all'), z.coerce.number().int().positive()]).optional(),
  employeeId: z.coerce.number().int().positive().optional(),
})
type Query = z.infer<typeof reportQuery>

type Figures = {
  saleCount: number
  quantity: number
  netCents: number
  costCents: number
  uncostedCents: number
  discountCents: number
  taxCents: number
  owedCents: number
}
type Row = Figures & { key: string | number | null; name: string; soldBy?: 'unit' | 'weight'; photoId?: string | null; rate?: number }

async function storeIds(me: Auth, store: Query['store']): Promise<number[]> {
  const { rows } = await pool.query<{ id: number }>(`SELECT s.id FROM stores s WHERE ${MY_STORES} AND ($4::int IS NULL OR s.id = $4)`, [
    me.businessId,
    me.employeeId,
    me.role,
    store === 'all' ? null : (store ?? me.storeId),
  ])
  if (!rows.length) throw new HttpError(403, 'store_forbidden', 'Vous ne travaillez pas dans ce magasin')
  return rows.map((r) => r.id)
}

// $1 = shops, $2 = from, $3 = to (days in Haiti, both included), $4 = time zone, $5 = seller or NULL.
// A refund takes away from the person who made the sale, on the day it is paid back: the same rule as the commission.
const TICKETS = `
  SELECT t.id, t.kind, t.store_id, t.customer_id, CASE WHEN t.kind = 'sale' THEN 1 ELSE -1 END AS sign, coalesce(s.employee_id, t.employee_id) AS employee_id,
         to_char(t.created_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day, to_char(t.created_at AT TIME ZONE $4, 'HH24') AS hour
  FROM tickets t LEFT JOIN tickets s ON s.id = t.refund_of
  WHERE t.store_id = ANY($1::int[]) AND t.status = 'completed'
    AND t.created_at >= ($2::date)::timestamp AT TIME ZONE $4 AND t.created_at < ($3::date + 1)::timestamp AT TIME ZONE $4
    AND ($5::int IS NULL OR coalesce(s.employee_id, t.employee_id) = $5)`
const LINES = `WITH t AS (${TICKETS}), l AS (SELECT t.*, i.product_id, i.quantity, i.line_total_cents, i.cost_cents, i.discount_cents, i.included_tax_cents, i.added_tax_cents FROM ticket_items i JOIN t ON t.id = i.ticket_id)`
// The cost was copied on each line the day of the sale: a later price never rewrites the past.
const FIGURES = `(count(DISTINCT l.id) FILTER (WHERE l.kind = 'sale'))::int AS "saleCount",
  coalesce(sum(l.sign * l.quantity), 0)::float AS quantity,
  coalesce(sum(l.sign * l.line_total_cents), 0)::float AS "netCents",
  coalesce(sum(l.sign * l.discount_cents), 0)::float AS "discountCents",
  coalesce(sum(l.sign * round(l.cost_cents * l.quantity)), 0)::float AS "costCents",
  coalesce(sum(l.sign * l.line_total_cents) FILTER (WHERE l.cost_cents IS NULL), 0)::float AS "uncostedCents",
  coalesce(sum(l.sign * (l.included_tax_cents + l.added_tax_cents)), 0)::float AS "taxCents",
  coalesce(sum(l.sign * l.included_tax_cents) FILTER (WHERE l.cost_cents IS NOT NULL), 0)::float AS "owedCents"`

/** Profit only where the cost is known; `uncostedCents` says how much of the sales it leaves out. */
const withProfit = <T extends Figures>({ owedCents, ...row }: T) => ({
  ...row,
  profitCents: row.netCents - row.uncostedCents - row.costCents - owedCents, // a tax inside the price is not earned
})

async function salesReport(me: Auth, q: Query) {
  periodDays(q.from, q.to)
  const params = [await storeIds(me, q.store), q.from, q.to, TIMEZONE, q.employeeId ?? null]
  // Together: were one to fail while the other is not awaited yet, nobody would catch its error.
  const [totals, rows] = await Promise.all([
    pool.query<Figures>(`${LINES} SELECT ${FIGURES} FROM l`, params),
    q.by === 'payment' ? paymentRows(params) : cutRows(q.by, params),
  ])
  return { total: withProfit(totals.rows[0]!), rows }
}

/** What went in and out by each method. The cash is what was really handed over, so its rounding shows here and nowhere else. */
async function paymentRows(params: unknown[]) {
  // Shops name their own payment methods: "MonCash" here and "MonCash" there are one line.
  const { rows } = await pool.query<{ key: string; name: string; kind: string; saleCount: number; netCents: number }>(
    `WITH t AS (${TICKETS})
     SELECT m.kind || ':' || m.name AS key, m.name, m.kind, (count(DISTINCT t.id) FILTER (WHERE t.kind = 'sale'))::int AS "saleCount",
            sum(t.sign * p.amount_cents)::float AS "netCents"
     FROM payments p JOIN t ON t.id = p.ticket_id JOIN payment_methods m ON m.id = p.method_id
     WHERE p.status = 'accepted' GROUP BY m.kind, m.name ORDER BY "netCents" DESC, m.name`,
    params,
  )
  return rows
}

async function cutRows(by: keyof typeof CUTS, params: unknown[]) {
  const cut = CUTS[by]
  const { rows } = await pool.query<Row>(
    `${LINES}
     SELECT ${cut.key} AS key, ${cut.name} AS name, ${FIGURES}${by === 'item' ? ', p.sold_by AS "soldBy", p.photo_id AS "photoId"' : ''}
            ${by === 'employee' ? ', e.commission_rate::float AS rate' : ''}
     FROM l JOIN products p ON p.id = l.product_id LEFT JOIN categories c ON c.id = p.category_id
     JOIN employees e ON e.id = l.employee_id JOIN stores st ON st.id = l.store_id LEFT JOIN customers cu ON cu.id = l.customer_id
     GROUP BY ${cut.key}, ${cut.name}${by === 'item' ? ', p.sold_by, p.photo_id' : by === 'employee' ? ', e.commission_rate' : ''}
     ORDER BY ${cut.sort}`,
    params,
  )
  return rows.map(({ rate, ...row }) => ({
    ...withProfit(row),
    ...(rate !== undefined && {
      commissionCents: computeReport({ soldCount: row.saleCount, cancelledCount: 0, totalCents: row.netCents }, rate).commissionCents,
    }),
  }))
}

salesReportsRouter.get('/reports/sales', requireRole('manager'), async (req, res) => {
  res.json(await salesReport(authOf(res.locals), reportQuery.parse(req.query)))
})

salesReportsRouter.get('/reports/sales.csv', requireRole('manager'), async (req, res) => {
  const q = reportQuery.parse(req.query)
  const { rows } = await salesReport(authOf(res.locals), q)
  const header = [TITLES[q.by], 'Ventes']
  if (q.by === 'item') header.push('Quantité')
  header.push(q.by === 'payment' ? 'Encaissé HTG' : 'Total net HTG')
  if (q.by !== 'payment') header.push('Coût HTG', 'Bénéfice HTG', 'Ventes sans coût connu HTG')
  if (q.by === 'employee') header.push('Commission HTG')
  sendCsv(
    res,
    `ventes-par-${TITLES[q.by].toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}-${q.from}-${q.to}.csv`,
    header,
    rows.map((r) => {
      const line = [cell(q.by === 'hour' ? `${r.name}h` : r.name), String(r.saleCount)]
      if (q.by === 'item' && 'quantity' in r) line.push(String(r.quantity).replace('.', ','))
      line.push(money(r.netCents))
      if ('profitCents' in r) line.push(money(r.costCents), money(r.profitCents), money(r.uncostedCents))
      if ('commissionCents' in r && r.commissionCents !== undefined) line.push(money(r.commissionCents))
      return line
    }),
  )
})
