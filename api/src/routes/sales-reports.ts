import { Router } from 'express'
import { z } from 'zod'
import { type Auth, authOf, requireRight } from '../auth.js'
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
  service: {
    key: 'l.service',
    name: `CASE l.service WHEN 'here' THEN 'Sur place' WHEN 'takeaway' THEN 'À emporter' WHEN 'delivery' THEN 'Livraison' ELSE 'Non précisé' END`,
    sort: '"netCents" DESC, name',
  },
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
  service: 'Service',
  payment: 'Paiement',
  discount: 'Remise',
  tax: 'Taxe',
  option: 'Supplément',
}

const SIDE_TITLES = { payment: 'Encaissé HTG', discount: 'Remise donnée HTG', tax: 'Taxe HTG', option: 'Total avant remise HTG' }
/** Cuts that are not made of whole lines: what they add up to is not the sales, and they have no profit. */
type Side = 'payment' | 'discount' | 'tax' | 'option'
const isSide = (by: keyof typeof TITLES): by is Side => !(by in CUTS)

const storeChoice = z.union([z.literal('all'), z.coerce.number().int().positive()]).optional()
/** Nothing: the open shop. Another shop, or all of them, among those this person works in. */
export const reportScope = z.object({ store: storeChoice, employeeId: z.coerce.number().int().positive().optional() })

const reportQuery = reportScope
  .extend({
    by: z.enum(['item', 'category', 'employee', 'customer', 'store', 'day', 'hour', 'service', 'payment', 'discount', 'tax', 'option']),
    from: z.iso.date(),
    to: z.iso.date(),
    // From 11 to 14: the sales of 11:00 to 13:59. From 22 to 2 goes over midnight.
    fromHour: z.coerce.number().int().min(0).max(23).optional(),
    toHour: z.coerce.number().int().min(1).max(24).optional(),
  })
  .refine((q) => (q.fromHour === undefined) === (q.toHour === undefined) && (q.fromHour === undefined || q.fromHour !== q.toHour), {
    message: 'Two different hours, or none',
    path: ['toHour'],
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

export async function storeIds(me: Auth, store: Query['store']): Promise<number[]> {
  const { rows } = await pool.query<{ id: number }>(`SELECT s.id FROM stores s WHERE ${MY_STORES} AND ($4::int IS NULL OR s.id = $4)`, [
    me.businessId,
    me.employeeId,
    me.role,
    store === 'all' ? null : (store ?? me.storeId),
  ])
  if (!rows.length) throw new HttpError(403, 'store_forbidden', 'Vous ne travaillez pas dans ce magasin')
  return rows.map((r) => r.id)
}

// $1 = shops, $2 = from, $3 = to (days in Haiti, both included), $4 = time zone, $5 = seller or NULL, $6 and $7 = hours or NULL.
// A refund takes away from the person who made the sale, on the day it is paid back: the same rule as the commission.
const TICKETS = `
  SELECT t.id, t.kind, t.store_id, t.customer_id, CASE WHEN t.kind = 'sale' THEN 1 ELSE -1 END AS sign, coalesce(s.employee_id, t.employee_id) AS employee_id,
         coalesce(s.id, t.id) AS sale_id, coalesce(s.service, t.service) AS service,
         to_char(t.created_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day, to_char(t.created_at AT TIME ZONE $4, 'HH24') AS hour
  FROM tickets t LEFT JOIN tickets s ON s.id = t.refund_of
  WHERE t.store_id = ANY($1::int[]) AND t.status = 'completed'
    AND t.created_at >= ($2::date)::timestamp AT TIME ZONE $4 AND t.created_at < ($3::date + 1)::timestamp AT TIME ZONE $4
    AND ($5::int IS NULL OR coalesce(s.employee_id, t.employee_id) = $5)
    AND ($6::int IS NULL OR CASE WHEN $6 < $7::int THEN extract(hour FROM t.created_at AT TIME ZONE $4) >= $6 AND extract(hour FROM t.created_at AT TIME ZONE $4) < $7
                                 ELSE extract(hour FROM t.created_at AT TIME ZONE $4) >= $6 OR extract(hour FROM t.created_at AT TIME ZONE $4) < $7 END)`
const LINES = `WITH t AS (${TICKETS}), l AS (SELECT t.*, i.id AS line_id, i.product_id, i.quantity, i.line_total_cents, i.cost_cents, i.discount_cents, i.included_tax_cents, i.added_tax_cents FROM ticket_items i JOIN t ON t.id = i.ticket_id)`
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
  const params = [await storeIds(me, q.store), q.from, q.to, TIMEZONE, q.employeeId ?? null, q.fromHour ?? null, q.toHour ?? null]
  // Together: were one to fail while the other is not awaited yet, nobody would catch its error.
  const [totals, rows] = await Promise.all([
    pool.query<Figures>(`${LINES} SELECT ${FIGURES} FROM l`, params),
    isSide(q.by) ? sideRows(q.by, params) : cutRows(q.by, params),
  ])
  return { total: withProfit(totals.rows[0]!), rows }
}

type SideRow = { key: string; name: string; saleCount: number; netCents: number; baseCents?: number }

// A refund takes back its share of the discount, of the tax and of the extras, so it counts against each of them too.
const SIDES: Record<Exclude<Side, 'payment'>, string> = {
  // Several on one sale: each takes its share of what a line lost, by its part of the whole.
  discount: `SELECT d.name AS key, d.name, (count(DISTINCT l.id) FILTER (WHERE l.kind = 'sale'))::int AS "saleCount",
                    round(sum(l.sign * l.discount_cents * d.cents::numeric / d.whole))::float AS "netCents"
             FROM l JOIN (SELECT *, sum(cents) OVER (PARTITION BY ticket_id) AS whole FROM ticket_discounts) d ON d.ticket_id = l.sale_id AND d.whole > 0
             WHERE l.discount_cents > 0 GROUP BY d.name ORDER BY "netCents" DESC, name`,
  // By rate too: the same name at 10 % then 12 % is declared on two lines. baseCents: the sales it was counted on, without any tax.
  tax: `SELECT x.name || ':' || x.rate AS key, x.name || ' ' || replace(trim_scale(x.rate / 100.0)::text, '.', ',') || ' %' AS name,
               (count(DISTINCT l.id) FILTER (WHERE l.kind = 'sale'))::int AS "saleCount", sum(l.sign * x.cents)::float AS "netCents",
               sum(l.sign * (l.line_total_cents - l.included_tax_cents))::float AS "baseCents"
        FROM l JOIN ticket_item_taxes x ON x.line_id = l.line_id GROUP BY x.name, x.rate ORDER BY "netCents" DESC, name`,
  // At their own price, before any discount: a discount is given on the whole line.
  option: `SELECT o.group_name || ':' || o.name AS key, o.name || ' (' || o.group_name || ')' AS name,
                  (count(DISTINCT l.id) FILTER (WHERE l.kind = 'sale'))::int AS "saleCount", sum(l.sign * l.quantity)::float AS quantity,
                  sum(l.sign * round(o.price_cents * l.quantity))::float AS "netCents"
           FROM l JOIN ticket_item_options o ON o.line_id = l.line_id GROUP BY o.group_name, o.name ORDER BY "netCents" DESC, quantity DESC, name`,
}
const sideRows = async (by: Side, params: unknown[]) =>
  by === 'payment' ? paymentRows(params) : (await pool.query<SideRow>(`${LINES} ${SIDES[by]}`, params)).rows

/** What went in and out by each method. The cash is what was really handed over, so its rounding shows here and nowhere else. */
async function paymentRows(params: unknown[]) {
  // Shops name their own payment methods: "MonCash" here and "MonCash" there are one line.
  const { rows } = await pool.query<SideRow & { kind: string }>(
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

salesReportsRouter.get('/reports/sales', requireRight('reports'), async (req, res) => {
  res.json(await salesReport(authOf(res.locals), reportQuery.parse(req.query)))
})

salesReportsRouter.get('/reports/sales.csv', requireRight('reports'), async (req, res) => {
  const q = reportQuery.parse(req.query)
  const { rows } = await salesReport(authOf(res.locals), q)
  const header = [TITLES[q.by], 'Ventes']
  if (q.by === 'item' || q.by === 'option') header.push('Quantité')
  if (q.by === 'tax') header.push('Ventes taxées hors taxe HTG')
  header.push(isSide(q.by) ? SIDE_TITLES[q.by] : 'Total net HTG')
  if (!isSide(q.by)) header.push('Coût HTG', 'Bénéfice HTG', 'Ventes sans coût connu HTG')
  if (q.by === 'employee') header.push('Commission HTG')
  sendCsv(
    res,
    `ventes-par-${TITLES[q.by].toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}-${q.from}-${q.to}.csv`,
    header,
    rows.map((r) => {
      const line = [cell(q.by === 'hour' ? `${r.name}h` : r.name), String(r.saleCount)]
      if ((q.by === 'item' || q.by === 'option') && 'quantity' in r) line.push(String(r.quantity).replace('.', ','))
      if ('baseCents' in r) line.push(money(r.baseCents ?? 0))
      line.push(money(r.netCents))
      if ('profitCents' in r) line.push(money(r.costCents), money(r.profitCents), money(r.uncostedCents))
      if ('commissionCents' in r && r.commissionCents !== undefined) line.push(money(r.commissionCents))
      return line
    }),
  )
})
