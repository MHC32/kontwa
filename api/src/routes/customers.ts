import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import {
  cardProgress,
  createCustomer,
  customerAddress,
  customerConflict,
  customerEmail,
  customerName,
  customerNote,
  customerNotFound,
  customerPhone,
  markEarned,
} from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { movePoints } from '../points.js'

export const customersRouter = Router()

const body = z.object({ fullName: customerName, phone: customerPhone, note: customerNote, email: customerEmail, address: customerAddress })
const listQuery = z.object({
  search: z.string().trim().min(2).max(40).optional(),
  card: z.enum(['with', 'without', 'waiting']).optional(), // waiting: earned, not given yet
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})
const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id

const IDENTITY = `c.id, c.number, c.full_name AS "fullName", c.phone, c.points`
const HISTORY = 20 // per page
const TICKET = `t.id, t.code, t.kind, t.status, t.total_cents AS "totalCents", t.created_at AS "createdAt", t.store_id AS "storeId", s.name AS "storeName"
  FROM tickets t JOIN stores s ON s.id = t.store_id`
const CARD = `(SELECT k.id FROM store_cards k WHERE k.customer_id = c.id)`
// $2 = part of the name, $3 = digits of the phone, $4 = the number on the card
const MATCH = `c.business_id = $1 AND ($2::text IS NULL OR c.full_name ILIKE $2 OR c.phone LIKE $3 OR c.number = $4)`
function matchParams(businessId: number, search: string | undefined) {
  if (!search) return [businessId, null, null, null]
  const digits = search.replace(/\D/g, '')
  return [
    businessId,
    `%${search.replace(/[\\%_]/g, '\\$&')}%`,
    digits.length >= 4 ? `%${digits}%` : null,
    /^\d{1,9}$/.test(search) ? Number(search) : null,
  ]
}

// The till: finds one person. Never the whole list, which a seller could walk away with.
customersRouter.get('/customers/search', async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2).max(40) }).parse(req.query)
  const { rows } = await pool.query(`SELECT ${IDENTITY}, ${CARD} AS "cardId" FROM customers c WHERE ${MATCH} ORDER BY c.full_name, c.id LIMIT 8`, [
    ...matchParams(authOf(res.locals).businessId, q),
  ])
  res.json({ customers: rows })
})

customersRouter.get('/customers', requireRole('manager'), async (req, res) => {
  const { search, card, page, limit } = listQuery.parse(req.query)
  const FILTER = `${MATCH} AND CASE $5::text WHEN 'with' THEN ${CARD} IS NOT NULL WHEN 'without' THEN ${CARD} IS NULL
    WHEN 'waiting' THEN ${CARD} IS NULL AND c.card_earned_at IS NOT NULL ELSE true END`
  const params = matchParams(authOf(res.locals).businessId, search)
  const [customers, totals] = await Promise.all([
    pool.query(
      `SELECT ${IDENTITY}, ${CARD} AS "cardId", c.card_earned_at IS NOT NULL AS "cardEarned", s.count AS "saleCount", s.net AS "spentCents", s.last AS "lastSaleAt"
       FROM customers c, LATERAL (
         SELECT (count(*) FILTER (WHERE t.kind = 'sale'))::int AS count, max(t.created_at) FILTER (WHERE t.kind = 'sale') AS last,
                coalesce(sum(CASE WHEN t.kind = 'sale' THEN t.total_cents ELSE -t.total_cents END), 0)::float AS net
         FROM tickets t WHERE t.customer_id = c.id AND t.status = 'completed') s
       WHERE ${FILTER} ORDER BY s.last DESC NULLS LAST, c.id DESC LIMIT $6 OFFSET $7`,
      [...params, card ?? null, limit, (page - 1) * limit],
    ),
    pool.query<{ everyone: number; with: number; waiting: number }>(
      `SELECT count(*)::int AS everyone, (count(*) FILTER (WHERE ${CARD} IS NOT NULL))::int AS with,
              (count(*) FILTER (WHERE ${CARD} IS NULL AND c.card_earned_at IS NOT NULL))::int AS waiting
       FROM customers c WHERE ${MATCH}`,
      params,
    ),
  ])
  const { everyone, with: having, waiting } = totals.rows[0]!
  const counts = { all: everyone, with: having, without: everyone - having, waiting }
  res.json({ customers: customers.rows, counts, total: counts[card ?? 'all'] })
})

// A seller may add one: it happens in front of the customer, at the till.
customersRouter.post('/customers', async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const person = body.parse(req.body)
  const id = await withTransaction((db) => createCustomer(db, { businessId, employeeId, ...person, phone: person.phone ?? null })).catch(
    customerConflict,
  )
  const { rows } = await pool.query(`SELECT ${IDENTITY}, ${CARD} AS "cardId" FROM customers c WHERE id = $1`, [id])
  res.status(201).json(rows[0])
})

customersRouter.put('/customers/:id', requireRight('customers'), async (req, res) => {
  const { fullName, phone, note, email, address } = body.parse(req.body)
  const { rows } = await pool
    .query(
      `UPDATE customers c SET full_name = $3, phone = $4, note = $5, email = $6, address = $7 WHERE id = $1 AND business_id = $2 RETURNING ${IDENTITY}, note, email, address`,
      [idOf(req.params), authOf(res.locals).businessId, fullName, phone ?? null, note || null, email || null, address || null],
    )
    .catch(customerConflict)
  if (!rows[0]) throw customerNotFound()
  res.json(rows[0])
})

// The next page of what they bought: from the ticket after the last one shown.
customersRouter.get('/customers/:id/tickets', requireRole('manager'), async (req, res) => {
  const { before } = z.object({ before: z.coerce.number().int().positive() }).parse(req.query)
  const { rows } = await pool.query(
    `SELECT ${TICKET} JOIN customers c ON c.id = t.customer_id WHERE c.id = $1 AND c.business_id = $2 AND t.id < $3 ORDER BY t.id DESC LIMIT ${HISTORY}`,
    [idOf(req.params), authOf(res.locals).businessId, before],
  )
  res.json({ tickets: rows })
})

// Given for a birthday, or taken away after a mistake: by hand, with a reason that stays.
customersRouter.post('/customers/:id/points', requireRight('customers'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const { points, reason } = z
    .object({
      points: z
        .number()
        .int()
        .min(-1_000_000)
        .max(1_000_000)
        .refine((n) => n !== 0),
      reason: z.string().trim().min(1).max(200),
    })
    .parse(req.body)
  const id = idOf(req.params)
  await withTransaction(async (db) => {
    const known = await db.query('SELECT 1 FROM customers WHERE id = $1 AND business_id = $2', [id, businessId])
    if (!known.rowCount) throw customerNotFound()
    await movePoints(db, { kind: 'adjust', customerId: id, points, reason, storeId, employeeId })
  })
  res.status(204).end()
})

customersRouter.get('/settings/points', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query('SELECT points_rate AS rate FROM businesses WHERE id = $1', [authOf(res.locals).businessId])
  res.json(rows[0])
})

// The owner only, like the other rules about customers. At zero nothing more is earned, and what customers have stays theirs to spend.
customersRouter.put('/settings/points', requireRole('owner'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { rate } = z.object({ rate: z.number().int().min(0).max(2000) }).parse(req.body)
  await withTransaction(async (db) => {
    await db.query('UPDATE businesses SET points_rate = $2 WHERE id = $1', [businessId, rate])
    if (rate === 0) return
    // From the first time points exist, every shop accepts them. A new shop copies the methods of another one.
    await db.query(
      `INSERT INTO payment_methods (store_id, name, kind) SELECT id, 'Points', 'points' FROM stores WHERE business_id = $1 ON CONFLICT DO NOTHING`,
      [businessId],
    )
  })
  res.json({ rate })
})

customersRouter.get('/customers/:id', requireRole('manager'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const id = idOf(req.params)
  const { rows } = await pool.query(
    `SELECT ${IDENTITY}, c.note, c.email, c.address, c.created_at AS "createdAt",
            (SELECT linked_at FROM customer_phone_links WHERE customer_id = c.id) AS "phoneLinkedAt",
            (SELECT json_build_object('id', k.id, 'cardNumber', k.card_number, 'design', k.design, 'status', k.status, 'balanceCents', k.balance_cents)
             FROM store_cards k WHERE k.customer_id = c.id) AS card,
            -- Every shop of the business: the customer is the same person in all of them.
            (SELECT coalesce(json_agg(x ORDER BY x.id DESC), '[]') FROM (SELECT ${TICKET} WHERE t.customer_id = c.id ORDER BY t.id DESC LIMIT ${HISTORY}) x) AS tickets,
            (SELECT coalesce(json_agg(x ORDER BY x.id DESC), '[]') FROM (
               SELECT m.id, m.kind, m.points, m.balance_after AS balance, m.reason, m.created_at AS "createdAt", e.full_name AS "employeeName", m.ticket_id AS "ticketId"
               FROM point_movements m JOIN employees e ON e.id = m.employee_id WHERE m.customer_id = c.id ORDER BY m.id DESC LIMIT ${HISTORY}) x) AS "pointMovements",
            (SELECT coalesce(sum(CASE WHEN t.kind = 'sale' THEN t.total_cents ELSE -t.total_cents END), 0)::float
             FROM tickets t WHERE t.customer_id = c.id AND t.status = 'completed') AS "spentCents",
            (SELECT count(*)::int FROM tickets t WHERE t.customer_id = c.id AND t.status = 'completed' AND t.kind = 'sale') AS "saleCount"
     FROM customers c WHERE c.id = $1 AND c.business_id = $2`,
    [id, businessId],
  )
  if (!rows[0]) throw customerNotFound()
  res.json({ ...rows[0], progress: await cardProgress(pool, businessId, id) })
})

const RULE = `card_rule AS rule, card_rule_product_id AS "productId",
  (SELECT name FROM products WHERE id = card_rule_product_id) AS "productName", card_rule_purchases AS purchases, card_rule_min_cents AS "minCents",
  card_rule_amount_cents AS "amountCents"`
const cents = z.number().int().positive().max(1_000_000_000)
const ruleBody = z.discriminatedUnion('rule', [
  z.object({ rule: z.literal('free') }),
  z.object({ rule: z.literal('sold'), productId: z.number().int().positive() }),
  z.object({ rule: z.literal('purchases'), purchases: z.number().int().min(1).max(1000), minCents: cents.or(z.literal(0)).default(0) }),
  z.object({ rule: z.literal('amount'), amountCents: cents }),
])

customersRouter.get('/settings/card-rule', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${RULE} FROM businesses WHERE id = $1`, [authOf(res.locals).businessId])
  res.json(rows[0])
})

// The owner only, like the other card rules. Cards already earned stay earned.
customersRouter.put('/settings/card-rule', requireRole('owner'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const rule = ruleBody.parse(req.body)
  if (rule.rule === 'sold') {
    const item = await pool.query('SELECT 1 FROM products WHERE id = $1 AND business_id = $2 AND archived_at IS NULL', [rule.productId, businessId])
    if (!item.rowCount) throw new HttpError(404, 'product_not_found', 'Article introuvable')
  }
  // What the chosen rule does not use keeps its last value, for the day the owner comes back to it.
  const { rows } = await pool.query(
    `UPDATE businesses SET card_rule = $2, card_rule_product_id = coalesce($3, card_rule_product_id), card_rule_purchases = coalesce($4, card_rule_purchases),
            card_rule_min_cents = coalesce($5, card_rule_min_cents), card_rule_amount_cents = coalesce($6, card_rule_amount_cents)
     WHERE id = $1 RETURNING ${RULE}`,
    [
      businessId,
      rule.rule,
      'productId' in rule ? rule.productId : null,
      'purchases' in rule ? rule.purchases : null,
      'minCents' in rule ? rule.minCents : null,
      'amountCents' in rule ? rule.amountCents : null,
    ],
  )
  await markEarned(pool, businessId) // those who already bought enough
  res.json(rows[0])
})
