import { randomInt } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { computeReport } from '../report.js'

const createBody = z.object({
  items: z
    .array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive() }))
    .min(1)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate product'),
  amountReceivedCents: z.number().int().nonnegative(),
})

const listQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

const reportQuery = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
})

const TIMEZONE = 'America/Port-au-Prince'

const newCode = () => `KT${Date.now().toString(36).toUpperCase()}${randomInt(36 ** 3).toString(36).toUpperCase().padStart(3, '0')}`

export const ticketsRouter = Router()

ticketsRouter.post('/tickets', async (req, res) => {
  const { employeeId, storeId } = authOf(res.locals)
  const { items, amountReceivedCents } = createBody.parse(req.body)

  const ticket = await withTransaction(async (db) => {
    // FOR UPDATE locks the rows: two sellers cannot sell the last unit at the same time.
    const { rows: products } = await db.query<{ id: number; name: string; price_cents: number; stock: number }>(
      `SELECT id, name, price_cents, stock FROM products
       WHERE store_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE`,
      [storeId, items.map((i) => i.productId)],
    )
    const byId = new Map(products.map((p) => [p.id, p]))

    let totalCents = 0
    for (const item of items) {
      const product = byId.get(item.productId)
      if (!product) throw new HttpError(404, 'product_not_found', `Produit ${item.productId} introuvable`)
      if (product.stock < item.quantity) {
        throw new HttpError(409, 'insufficient_stock', `Stock insuffisant pour ${product.name} (reste ${product.stock})`)
      }
      totalCents += product.price_cents * item.quantity
    }
    if (amountReceivedCents < totalCents) {
      throw new HttpError(422, 'amount_insufficient', 'Montant reçu insuffisant')
    }

    const { rows } = await db.query<{ id: number; code: string; created_at: Date }>(
      `INSERT INTO tickets (code, store_id, employee_id, total_cents, amount_received_cents, change_cents)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, code, created_at`,
      [newCode(), storeId, employeeId, totalCents, amountReceivedCents, amountReceivedCents - totalCents],
    )
    const created = rows[0]!
    for (const item of items) {
      const product = byId.get(item.productId)!
      await db.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, product.id])
      await db.query(
        `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity) VALUES ($1, $2, $3, $4, $5)`,
        [created.id, product.id, product.name, product.price_cents, item.quantity],
      )
    }
    return {
      id: created.id,
      code: created.code,
      createdAt: created.created_at,
      totalCents,
      amountReceivedCents,
      changeCents: amountReceivedCents - totalCents,
      items: items.map((i) => ({ ...i, name: byId.get(i.productId)!.name, unitPriceCents: byId.get(i.productId)!.price_cents })),
    }
  })
  res.status(201).json(ticket)
})

ticketsRouter.get('/tickets', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const { before, limit } = listQuery.parse(req.query)
  const { rows } = await pool.query(
    `SELECT id, code, total_cents AS "totalCents", status, created_at AS "createdAt"
     FROM tickets WHERE employee_id = $1 AND ($2::int IS NULL OR id < $2)
     ORDER BY id DESC LIMIT $3`,
    [employeeId, before ?? null, limit],
  )
  res.json({ tickets: rows, nextBefore: rows.length === limit ? rows.at(-1)!.id : null })
})

ticketsRouter.delete('/tickets/:id', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE tickets SET status = 'deleted', deleted_at = now()
       WHERE id = $1 AND employee_id = $2 AND status = 'completed'`,
      [id, employeeId],
    )
    if (!rowCount) throw new HttpError(404, 'ticket_not_found', 'Ticket introuvable ou déjà supprimé')
    // Deleting a sale puts the goods back on the shelf.
    await db.query(
      `UPDATE products p SET stock = p.stock + ti.quantity FROM ticket_items ti
       WHERE ti.ticket_id = $1 AND ti.product_id = p.id`,
      [id],
    )
  })
  res.status(204).end()
})

ticketsRouter.get('/reports', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const { from, to } = reportQuery.parse(req.query)
  if (from > to) throw new HttpError(400, 'invalid_range', 'La date de début doit précéder la date de fin')

  // Dates are calendar days in Haiti, inclusive on both ends.
  const { rows } = await pool.query<{ sold: string; deleted: string; total: string; rate: string }>(
    `SELECT
       count(*) FILTER (WHERE t.status = 'completed') AS sold,
       count(*) FILTER (WHERE t.status = 'deleted') AS deleted,
       coalesce(sum(t.total_cents) FILTER (WHERE t.status = 'completed'), 0) AS total,
       (SELECT commission_rate FROM employees WHERE id = $1) AS rate
     FROM tickets t
     WHERE t.employee_id = $1
       AND t.created_at >= ($2::date)::timestamp AT TIME ZONE $4
       AND t.created_at <  ($3::date + 1)::timestamp AT TIME ZONE $4`,
    [employeeId, from, to, TIMEZONE],
  )
  const row = rows[0]!
  const report = computeReport(
    { soldCount: Number(row.sold), deletedCount: Number(row.deleted), totalCents: Number(row.total) },
    Number(row.rate),
  )
  res.json({ from, to, ...report })
})
