import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, approverFor, authOf, pinSchema } from '../auth.js'
import { customerNotFound } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { changesBetween, sendToKitchen, serviceSchema } from '../kitchen.js'
import { lineKey, linesSchema } from '../lines.js'
import { TILL_PRODUCT } from './store.js'

// Baskets put aside, shared by every till of the shop. They are paid by POST /tickets, which takes them away.
export const openTicketsRouter = Router()

const id = z.coerce.number().int().positive()
const body = z.object({
  name: z.string().trim().min(1).max(40),
  note: z.string().trim().max(200).default(''),
  customerId: z.number().int().positive().nullable().default(null),
  discountIds: z.array(z.number().int().positive()).max(5).default([]),
  service: serviceSchema,
  tableId: z.number().int().positive().nullable().default(null),
  items: linesSchema,
})
type Body = z.infer<typeof body>
type Version = { id: number; version: number }
const versionSchema = z.object({ id: z.number().int().positive(), version: z.number().int().positive() })
const tableTaken = wordConflict({ open_tickets_table_id_key: ['table_taken', 'Cette table a déjà une commande'] })
const gone = () => new HttpError(409, 'open_ticket_gone', 'Ce ticket en attente a déjà été encaissé ou supprimé')
const changed = () => new HttpError(409, 'open_ticket_changed', 'Une autre caisse vient de changer ce ticket : rouvrez-le pour voir ses articles')

async function lockVersion(db: pg.PoolClient, storeId: number, { id, version }: Version) {
  const { rows } = await db.query<{ version: number }>('SELECT version FROM open_tickets WHERE id = $1 AND store_id = $2 FOR UPDATE', [id, storeId])
  if (!rows[0]) throw gone()
  if (rows[0].version !== version) throw changed()
}

const LINES = `SELECT l.product_id AS "productId", l.quantity::float AS quantity, l.unit_price_cents AS "unitPriceCents",
                      l.option_ids AS "optionIds", coalesce(l.note, '') AS note FROM open_ticket_lines l WHERE l.open_ticket_id = $1 ORDER BY l.id`
type Line = { productId: number; quantity: number; unitPriceCents: number | null; optionIds: number[]; note: string }

/**
 * What the ticket held. Taking something off it asks for the same right as cancelling a sale: the dish has been served,
 * and the money would go in a pocket. Asked before the transaction; `lockVersion` then makes sure that nothing moved meanwhile.
 */
export async function savedLines(me: Auth, ticket: Version, items: Body['items'], approverPin: string | undefined): Promise<Line[]> {
  const { rowCount } = await pool.query('SELECT 1 FROM open_tickets WHERE id = $1 AND store_id = $2 AND version = $3', [
    ticket.id,
    me.storeId,
    ticket.version,
  ])
  if (!rowCount) return [] // gone or changed: refused just after, with the right words
  const { rows } = await pool.query<Line>(LINES, [ticket.id])
  if (changesBetween(rows, items).some((l) => l.quantity < 0)) await approverFor(me, 'cancel', approverPin)
  return rows
}

/** The ticket being paid leaves the list, and gives its name. An older version is refused: what another till has just added would leave for free. */
export async function takeOpenTicket(db: pg.PoolClient, storeId: number, ticket: Version, offline: boolean): Promise<string | null> {
  if (!offline) await lockVersion(db, storeId, ticket) // paid without a connection: too late to refuse
  const { rows } = await db.query<{ name: string }>('DELETE FROM open_tickets WHERE id = $1 AND store_id = $2 RETURNING name', [ticket.id, storeId])
  return rows[0]?.name ?? null
}

// The prices of today, before any discount or tax: enough to tell two tickets apart.
openTicketsRouter.get('/open-tickets', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.note, t.service, t.table_id AS "tableId", t.version, t.created_at AS "createdAt", e.full_name AS "employeeName", x.*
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
    `SELECT t.id, t.name, t.note, t.service, t.table_id AS "tableId", t.version, t.discount_ids AS "discountIds",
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
    `SELECT l.product_id AS "productId", l.quantity::float AS quantity, l.unit_price_cents AS "unitPriceCents", coalesce(l.note, '') AS note,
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

async function checkAll(
  db: pg.PoolClient,
  shop: { businessId: number; storeId: number },
  { items, customerId, tableId }: Pick<Body, 'items' | 'customerId' | 'tableId'>,
) {
  if (tableId !== null) {
    const known = await db.query('SELECT 1 FROM dining_tables WHERE id = $1 AND store_id = $2', [tableId, shop.storeId])
    if (!known.rowCount) throw new HttpError(404, 'table_not_found', 'Cette table n’existe plus')
  }
  if (customerId !== null) {
    const known = await db.query('SELECT 1 FROM customers WHERE id = $1 AND business_id = $2', [customerId, shop.businessId])
    if (!known.rowCount) throw customerNotFound()
  }
  const ids = [...new Set(items.map((i) => i.productId))]
  const { rowCount } = await db.query('SELECT 1 FROM store_products WHERE store_id = $1 AND product_id = ANY($2::int[])', [shop.storeId, ids])
  if (rowCount !== ids.length) throw new HttpError(404, 'product_not_found', 'Un article de ce ticket est introuvable')
}

async function writeLines(db: pg.PoolClient, ticketId: number, items: Array<Omit<Line, 'unitPriceCents'> & { unitPriceCents?: number | null }>) {
  for (const i of items) {
    await db.query(
      'INSERT INTO open_ticket_lines (open_ticket_id, product_id, quantity, unit_price_cents, option_ids, note) VALUES ($1, $2, $3, $4, $5, $6)',
      [ticketId, i.productId, i.quantity, i.unitPriceCents ?? null, i.optionIds, i.note || null],
    )
  }
}

const orderOf = (openTicketId: number, t: Pick<Body, 'name' | 'service' | 'note'>) => ({
  openTicketId,
  name: t.name,
  service: t.service,
  note: t.note || null,
})

openTicketsRouter.post('/open-tickets', async (req, res) => {
  const me = authOf(res.locals)
  const { clientId, ...ticket } = body.extend({ clientId: z.uuid() }).parse(req.body)
  const saved = await withTransaction(async (db) => {
    await checkAll(db, me, ticket)
    const { rows } = await db.query<{ id: number; version: number }>(
      `INSERT INTO open_tickets (store_id, client_id, name, note, employee_id, customer_id, discount_ids, service, table_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (store_id, client_id) DO NOTHING RETURNING id, version`,
      [me.storeId, clientId, ticket.name, ticket.note || null, me.employeeId, ticket.customerId, ticket.discountIds, ticket.service, ticket.tableId],
    )
    if (rows[0]) {
      await writeLines(db, rows[0].id, ticket.items)
      await sendToKitchen(db, me, orderOf(rows[0].id, ticket), ticket.items)
    }
    return rows[0]
  }).catch(tableTaken)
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
  const { version, approverPin, ...ticket } = body.extend({ version: versionSchema.shape.version, approverPin: pinSchema.optional() }).parse(req.body)
  const before = await savedLines(me, { id: ticketId, version }, ticket.items, approverPin)
  const saved = await withTransaction(async (db) => {
    await lockVersion(db, me.storeId, { id: ticketId, version })
    await checkAll(db, me, ticket)
    await db.query(
      'UPDATE open_tickets SET name = $2, note = $3, customer_id = $4, discount_ids = $5, service = $6, table_id = $7, version = version + 1 WHERE id = $1',
      [ticketId, ticket.name, ticket.note || null, ticket.customerId, ticket.discountIds, ticket.service, ticket.tableId],
    )
    await db.query('DELETE FROM open_ticket_lines WHERE open_ticket_id = $1', [ticketId])
    await writeLines(db, ticketId, ticket.items)
    await sendToKitchen(db, me, orderOf(ticketId, ticket), changesBetween(before, ticket.items))
    return { id: ticketId, version: version + 1 }
  }).catch(tableTaken)
  res.json(saved)
})

const splitBody = z.object({
  version: versionSchema.shape.version,
  clientId: z.uuid(), // of the new ticket, so a resent split never splits twice
  name: body.shape.name,
  items: linesSchema, // what goes on it
})

// Friends who pay apart. Nothing is removed, so it takes no right; the kitchen has nothing new to make.
openTicketsRouter.post('/open-tickets/:id/split', async (req, res) => {
  const me = authOf(res.locals)
  const ticketId = id.parse(req.params.id)
  const { version, clientId, name, items } = splitBody.parse(req.body)
  const already = await pool.query('SELECT id, version FROM open_tickets WHERE store_id = $1 AND client_id = $2', [me.storeId, clientId])
  if (already.rows[0]) {
    res.json(already.rows[0])
    return
  }
  const made = await withTransaction(async (db) => {
    await lockVersion(db, me.storeId, { id: ticketId, version })
    const { rows: lines } = await db.query<Line>(LINES, [ticketId])
    const wanted = new Map(items.map((i) => [lineKey(i), i.quantity]))
    const moving: Line[] = []
    const staying = lines.flatMap((line) => {
      const quantity = wanted.get(lineKey(line)) ?? 0
      wanted.delete(lineKey(line))
      if (quantity > line.quantity) throw new HttpError(422, 'split_too_much', 'Ce ticket n’a pas autant d’articles')
      if (quantity > 0) moving.push({ ...line, quantity })
      const left = Math.round((line.quantity - quantity) * 1000) / 1000
      return left > 0 ? [{ ...line, quantity: left }] : []
    })
    if (wanted.size) throw new HttpError(422, 'split_too_much', 'Un de ces articles n’est pas sur ce ticket')
    if (!staying.length) throw new HttpError(422, 'split_everything', 'Laissez au moins un article sur le premier ticket')
    await db.query('DELETE FROM open_ticket_lines WHERE open_ticket_id = $1', [ticketId])
    await writeLines(db, ticketId, staying)
    await db.query('UPDATE open_tickets SET version = version + 1 WHERE id = $1', [ticketId])
    // The customer, the note and the discounts stay with the first ticket; the table too.
    const { rows } = await db.query<{ id: number; version: number }>(
      `INSERT INTO open_tickets (store_id, client_id, name, employee_id, service) SELECT store_id, $2, $3, $4, service FROM open_tickets WHERE id = $1 RETURNING id, version`,
      [ticketId, clientId, name, me.employeeId],
    )
    await writeLines(db, rows[0]!.id, moving)
    return rows[0]
  })
  res.status(201).json(made)
})

// Two tables become one: everything goes on this ticket, and the other one leaves the list.
openTicketsRouter.post('/open-tickets/:id/merge', async (req, res) => {
  const me = authOf(res.locals)
  const ticketId = id.parse(req.params.id)
  const { version, other } = z.object({ version: versionSchema.shape.version, other: versionSchema }).parse(req.body)
  if (other.id === ticketId) throw new HttpError(422, 'same_ticket', 'Choisissez un autre ticket')
  const saved = await withTransaction(async (db) => {
    // Always in the same order, so two tills merging the same pair never wait for each other for ever.
    for (const t of [{ id: ticketId, version }, other].sort((a, b) => a.id - b.id)) await lockVersion(db, me.storeId, t)
    const { rows: mine } = await db.query<Line>(LINES, [ticketId])
    const { rows: theirs } = await db.query<Line>(LINES, [other.id])
    const all = new Map(mine.map((l) => [lineKey(l), l]))
    for (const l of theirs) {
      const same = all.get(lineKey(l))
      if (same && same.unitPriceCents !== l.unitPriceCents) {
        throw new HttpError(409, 'merge_price', 'Un même article a deux prix différents sur ces tickets : encaissez-les à part')
      }
      all.set(lineKey(l), same ? { ...same, quantity: Math.round((same.quantity + l.quantity) * 1000) / 1000 } : l)
    }
    await db.query('DELETE FROM open_ticket_lines WHERE open_ticket_id = $1', [ticketId])
    await writeLines(db, ticketId, [...all.values()])
    await db.query('UPDATE kitchen_orders SET open_ticket_id = $1 WHERE open_ticket_id = $2', [ticketId, other.id])
    const { rowCount } = await db.query(
      `UPDATE open_tickets t SET version = t.version + 1, customer_id = coalesce(t.customer_id, o.customer_id),
              note = nullif(left(concat_ws(' / ', t.note, o.note), 200), ''), discount_ids = ARRAY(SELECT unnest(t.discount_ids) UNION SELECT unnest(o.discount_ids))
       FROM open_tickets o WHERE t.id = $1 AND o.id = $2 AND cardinality(ARRAY(SELECT unnest(t.discount_ids) UNION SELECT unnest(o.discount_ids))) <= 5`,
      [ticketId, other.id],
    )
    if (!rowCount) throw new HttpError(422, 'too_many_discounts', 'Ces deux tickets ont trop de remises ensemble : retirez-en une')
    await db.query('DELETE FROM open_tickets WHERE id = $1', [other.id])
    return { id: ticketId, version: version + 1 }
  })
  res.json(saved)
})

// Goods may have left with the customer: throwing a ticket away asks for the same right as cancelling a sale.
openTicketsRouter.post('/open-tickets/:id/discard', async (req, res) => {
  const me = authOf(res.locals)
  const { approverPin } = z.object({ approverPin: pinSchema.optional() }).parse(req.body ?? {})
  await approverFor(me, 'cancel', approverPin)
  const ticketId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rows } = await db.query<Pick<Body, 'name' | 'service' | 'note'>>(
      'SELECT name, service, note FROM open_tickets WHERE id = $1 AND store_id = $2 FOR UPDATE',
      [ticketId, me.storeId],
    )
    if (!rows[0]) throw gone()
    const { rows: lines } = await db.query<Line>(LINES, [ticketId])
    await sendToKitchen(db, me, orderOf(ticketId, rows[0]), changesBetween(lines, [])) // stop making them
    await db.query('DELETE FROM open_tickets WHERE id = $1', [ticketId])
  })
  res.status(204).end()
})
