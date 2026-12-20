import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { approverFor, authOf, pinSchema } from '../auth.js'
import { customerNotFound } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { linesSchema } from '../lines.js'
import { TILL_PRODUCT } from './store.js'

// Baskets put aside, shared by every till of the shop. They are paid by POST /tickets, which takes them away.
export const openTicketsRouter = Router()

const id = z.coerce.number().int().positive()
const body = z.object({
  name: z.string().trim().min(1).max(40),
  note: z.string().trim().max(200).default(''),
  customerId: z.number().int().positive().nullable().default(null),
  discountIds: z.array(z.number().int().positive()).max(5).default([]),
  items: linesSchema,
})
type Body = z.infer<typeof body>
const gone = () => new HttpError(409, 'open_ticket_gone', 'Ce ticket en attente a déjà été encaissé ou supprimé')
const changed = () => new HttpError(409, 'open_ticket_changed', 'Une autre caisse vient de changer ce ticket : rouvrez-le pour voir ses articles')

async function lockVersion(db: pg.PoolClient, storeId: number, { id, version }: { id: number; version: number }) {
  const { rows } = await db.query<{ version: number }>('SELECT version FROM open_tickets WHERE id = $1 AND store_id = $2 FOR UPDATE', [id, storeId])
  if (!rows[0]) throw gone()
  if (rows[0].version !== version) throw changed()
}

/** The ticket being paid leaves the list. An older version is refused: what another till has just added would leave for free. */
export async function takeOpenTicket(db: pg.PoolClient, storeId: number, ticket: { id: number; version: number }, offline: boolean) {
  if (!offline) await lockVersion(db, storeId, ticket) // paid without a connection: too late to refuse
  await db.query('DELETE FROM open_tickets WHERE id = $1 AND store_id = $2', [ticket.id, storeId])
}

// The prices of today, before any discount or tax: enough to tell two tickets apart.
openTicketsRouter.get('/open-tickets', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.note, t.version, t.created_at AS "createdAt", e.full_name AS "employeeName", x.*
     FROM open_tickets t JOIN employees e ON e.id = t.employee_id,
     LATERAL (SELECT count(*)::int AS "lineCount", coalesce(sum(round(l.quantity * (coalesce(l.unit_price_cents, sp.price_cents, p.price_cents)
                + coalesce((SELECT sum(o.price_cents) FROM modifier_options o WHERE o.id = ANY(l.option_ids)), 0)))), 0)::float AS "grossCents"
              FROM open_ticket_lines l JOIN products p ON p.id = l.product_id JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = t.store_id
              WHERE l.open_ticket_id = t.id) x
     WHERE t.store_id = $1 ORDER BY t.id DESC LIMIT 200`,
    [authOf(res.locals).storeId],
  )
  res.json({ openTickets: rows })
})

// Everything the till needs to carry on: the items as they are sold today. One gone from the shelf is left out, and named.
openTicketsRouter.get('/open-tickets/:id', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const ticketId = id.parse(req.params.id)
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.note, t.version, t.discount_ids AS "discountIds",
            (SELECT json_build_object('id', c.id, 'number', c.number, 'fullName', c.full_name, 'phone', c.phone, 'points', c.points,
                                      'cardId', (SELECT k.id FROM store_cards k WHERE k.customer_id = c.id AND k.status = 'active' LIMIT 1))
             FROM customers c WHERE c.id = t.customer_id) AS customer,
            (SELECT coalesce(json_agg(p.name), '[]') FROM open_ticket_lines l JOIN products p ON p.id = l.product_id
               LEFT JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = t.store_id
             WHERE l.open_ticket_id = t.id AND (p.archived_at IS NOT NULL OR sp.available IS NOT TRUE)) AS "goneItems"
     FROM open_tickets t WHERE t.id = $1 AND t.store_id = $2`,
    [ticketId, storeId],
  )
  if (!rows[0]) throw gone()
  const { rows: products } = await pool.query<{ id: number }>(
    `SELECT ${TILL_PRODUCT} WHERE sp.store_id = $1 AND sp.available AND p.archived_at IS NULL
       AND p.id IN (SELECT product_id FROM open_ticket_lines WHERE open_ticket_id = $2)`,
    [storeId, ticketId],
  )
  const byId = new Map(products.map((p) => [p.id, p]))
  const { rows: lines } = await pool.query<{ productId: number }>(
    `SELECT l.product_id AS "productId", l.quantity::float AS quantity, l.unit_price_cents AS "unitPriceCents",
            (SELECT coalesce(json_agg(json_build_object('id', o.id, 'name', o.name, 'priceCents', o.price_cents) ORDER BY o.position), '[]')
             FROM modifier_options o WHERE o.id = ANY(l.option_ids)) AS options
     FROM open_ticket_lines l WHERE l.open_ticket_id = $1 ORDER BY l.id`,
    [ticketId],
  )
  res.json({
    ...rows[0],
    lines: lines.flatMap(({ productId, ...line }) => (byId.has(productId) ? [{ ...line, item: byId.get(productId) }] : [])),
  })
})

async function checkAll(db: pg.PoolClient, shop: { businessId: number; storeId: number }, { items, customerId }: Body) {
  if (customerId !== null) {
    const known = await db.query('SELECT 1 FROM customers WHERE id = $1 AND business_id = $2', [customerId, shop.businessId])
    if (!known.rowCount) throw customerNotFound()
  }
  const ids = [...new Set(items.map((i) => i.productId))]
  const { rowCount } = await db.query('SELECT 1 FROM store_products WHERE store_id = $1 AND product_id = ANY($2::int[])', [shop.storeId, ids])
  if (rowCount !== ids.length) throw new HttpError(404, 'product_not_found', 'Un article de ce ticket est introuvable')
}

async function writeLines(db: pg.PoolClient, ticketId: number, items: Body['items']) {
  for (const i of items) {
    await db.query('INSERT INTO open_ticket_lines (open_ticket_id, product_id, quantity, unit_price_cents, option_ids) VALUES ($1, $2, $3, $4, $5)', [
      ticketId,
      i.productId,
      i.quantity,
      i.unitPriceCents ?? null,
      i.optionIds,
    ])
  }
}

openTicketsRouter.post('/open-tickets', async (req, res) => {
  const me = authOf(res.locals)
  const { clientId, ...ticket } = body.extend({ clientId: z.uuid() }).parse(req.body)
  const saved = await withTransaction(async (db) => {
    await checkAll(db, me, ticket)
    const { rows } = await db.query<{ id: number; version: number }>(
      `INSERT INTO open_tickets (store_id, client_id, name, note, employee_id, customer_id, discount_ids) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (store_id, client_id) DO NOTHING RETURNING id, version`,
      [me.storeId, clientId, ticket.name, ticket.note || null, me.employeeId, ticket.customerId, ticket.discountIds],
    )
    if (rows[0]) await writeLines(db, rows[0].id, ticket.items)
    return rows[0]
  })
  if (saved) {
    res.status(201).json(saved)
    return
  }
  const { rows } = await pool.query('SELECT id, version FROM open_tickets WHERE store_id = $1 AND client_id = $2', [me.storeId, clientId])
  res.json(rows[0])
})

openTicketsRouter.put('/open-tickets/:id', async (req, res) => {
  const me = authOf(res.locals)
  const ticketId = id.parse(req.params.id)
  const { version, ...ticket } = body.extend({ version: z.number().int().positive() }).parse(req.body)
  const saved = await withTransaction(async (db) => {
    await lockVersion(db, me.storeId, { id: ticketId, version })
    await checkAll(db, me, ticket)
    await db.query('UPDATE open_tickets SET name = $2, note = $3, customer_id = $4, discount_ids = $5, version = version + 1 WHERE id = $1', [
      ticketId,
      ticket.name,
      ticket.note || null,
      ticket.customerId,
      ticket.discountIds,
    ])
    await db.query('DELETE FROM open_ticket_lines WHERE open_ticket_id = $1', [ticketId])
    await writeLines(db, ticketId, ticket.items)
    return { id: ticketId, version: version + 1 }
  })
  res.json(saved)
})

// Goods may have left with the customer: throwing a ticket away asks for the same right as cancelling a sale.
openTicketsRouter.post('/open-tickets/:id/discard', async (req, res) => {
  const me = authOf(res.locals)
  const { approverPin } = z.object({ approverPin: pinSchema.optional() }).parse(req.body ?? {})
  await approverFor(me, 'cancel', approverPin)
  const { rowCount } = await pool.query('DELETE FROM open_tickets WHERE id = $1 AND store_id = $2', [id.parse(req.params.id), me.storeId])
  if (!rowCount) throw gone()
  res.status(204).end()
})
