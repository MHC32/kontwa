import { randomInt } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import type pg from 'pg'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { roundCash, type RoundingRule } from '../money.js'
import { computeReport } from '../report.js'

// Cash: the till sends what the customer handed over, the server works out what is due and the change.
// Other methods: the till sends the amount charged on them.
const paymentInput = z.union([
  z.object({ methodId: z.number().int().positive(), tenderedCents: z.number().int().nonnegative() }).strict(),
  z.object({ methodId: z.number().int().positive(), amountCents: z.number().int().positive() }).strict(),
  // Mobile money: an already accepted payment intent (see payments/mobile.ts), never a typed amount.
  z.object({ methodId: z.number().int().positive(), intentId: z.number().int().positive() }).strict(),
])

const createBody = z.object({
  clientId: z.uuid(), // created by the till, one per sale: resending it never sells twice
  items: z
    .array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive() }))
    .min(1)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate product'),
  payments: z.array(paymentInput).min(1).max(5),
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

type SaleBody = z.infer<typeof createBody>
type Ticket = {
  id: number
  clientId: string
  code: string
  createdAt: Date
  totalCents: number
  roundingCents: number
  changeCents: number
  items: Array<{ productId: number; quantity: number; name: string; unitPriceCents: number }>
  payments: Array<{ methodId: number; name: string; kind: string; amountCents: number; tenderedCents: number | null; changeCents: number; status: string; intentId: number | null }>
}

type Method = { id: number; name: string; kind: 'cash' | 'mobile' | 'card' | 'other'; rounding_step_cents: number | null; rounding_rule: RoundingRule }
type PaymentRow = { method: Method; amountCents: number; tenderedCents: number | null; changeCents: number; intentId: number | null }
type Intent = { id: number; method_id: number; status: string; amount_cents: number; used: boolean }
const FIELD_BY_KIND = { cash: 'tenderedCents', mobile: 'intentId', card: 'amountCents', other: 'amountCents' } as const

/**
 * Splits the bill between methods. Non-cash amounts are taken as given; cash pays what is left,
 * rounded to the coins in circulation. Returns the rows to store and the rounding difference.
 */
function settle(totalCents: number, input: SaleBody['payments'], methods: Map<number, Method>, intents: Map<number, Intent>) {
  const rows: PaymentRow[] = []
  let cash: { method: Method; tenderedCents: number } | undefined
  let nonCashCents = 0
  for (const p of input) {
    const method = methods.get(p.methodId)
    if (!method) throw new HttpError(404, 'payment_method_not_found', `Moyen de paiement ${p.methodId} introuvable`)
    const field = FIELD_BY_KIND[method.kind]
    if (!(field in p)) throw new HttpError(400, 'invalid_payment', `${method.name} : envoyer ${field}`)
    if ('tenderedCents' in p) {
      if (cash) throw new HttpError(400, 'invalid_payment', 'Un seul paiement en espèces par ticket')
      cash = { method, tenderedCents: p.tenderedCents }
    } else if ('intentId' in p) {
      const intent = intents.get(p.intentId)
      if (!intent || intent.method_id !== method.id) throw new HttpError(404, 'payment_not_found', 'Paiement mobile introuvable')
      if (intent.status !== 'accepted') throw new HttpError(409, 'payment_not_accepted', `Paiement mobile ${intent.status}`)
      if (intent.used) throw new HttpError(409, 'payment_already_used', 'Ce paiement a déjà servi pour un autre ticket')
      nonCashCents += intent.amount_cents
      rows.push({ method, amountCents: intent.amount_cents, tenderedCents: null, changeCents: 0, intentId: intent.id })
    } else {
      nonCashCents += p.amountCents
      rows.push({ method, amountCents: p.amountCents, tenderedCents: null, changeCents: 0, intentId: null })
    }
  }

  const leftCents = totalCents - nonCashCents
  if (leftCents < 0 || (cash && leftCents === 0)) throw new HttpError(422, 'overpaid', 'Les paiements dépassent le total')
  if (!cash) {
    if (leftCents > 0) throw new HttpError(422, 'amount_insufficient', 'Montant reçu insuffisant')
    return { rows, roundingCents: 0 }
  }
  // Rounding only touches the cash part: a card pays to the cent.
  const dueCents = roundCash(leftCents, cash.method.rounding_step_cents, cash.method.rounding_rule)
  if (cash.tenderedCents < dueCents) throw new HttpError(422, 'amount_insufficient', 'Montant reçu insuffisant')
  rows.push({ method: cash.method, amountCents: dueCents, tenderedCents: cash.tenderedCents, changeCents: cash.tenderedCents - dueCents, intentId: null })
  return { rows, roundingCents: dueCents - leftCents }
}

/** The ticket as the API returns it, the same whether just created or already recorded. */
async function findByClientId(db: pg.Pool | pg.PoolClient, storeId: number, clientId: string): Promise<Ticket | undefined> {
  const { rows } = await db.query<Ticket>(
    `SELECT t.id, t.client_id AS "clientId", t.code, t.created_at AS "createdAt", t.total_cents AS "totalCents",
            t.rounding_cents AS "roundingCents",
            (SELECT coalesce(sum(change_cents), 0)::int FROM payments WHERE ticket_id = t.id) AS "changeCents",
            (SELECT json_agg(json_build_object('productId', product_id, 'quantity', quantity, 'name', name,
                                               'unitPriceCents', unit_price_cents) ORDER BY product_id)
             FROM ticket_items WHERE ticket_id = t.id) AS items,
            (SELECT json_agg(json_build_object('methodId', method_id, 'name', method_name, 'kind', kind,
                                               'amountCents', amount_cents, 'tenderedCents', tendered_cents,
                                               'changeCents', change_cents, 'status', status, 'intentId', intent_id) ORDER BY id)
             FROM payments WHERE ticket_id = t.id) AS payments
     FROM tickets t
     WHERE t.store_id = $1 AND t.client_id = $2`,
    [storeId, clientId],
  )
  return rows[0]
}

/** A resent sale must be the same sale: a reused id with other content is a bug on the till, not a retry. */
function assertSameSale(ticket: Ticket, body: SaleBody): Ticket {
  const key = (items: Array<{ productId: number; quantity: number }>) =>
    items.map((i) => `${i.productId}x${i.quantity}`).sort().join(',')
  // What the till sent for each payment: the cash handed over, or the amount charged.
  const paid = (payments: Array<{ methodId: number; tenderedCents?: number | null; amountCents?: number; intentId?: number | null }>) =>
    payments.map((p) => `${p.methodId}:${p.tenderedCents ?? (p.intentId ? `intent${p.intentId}` : p.amountCents)}`).sort().join(',')
  if (key(ticket.items) !== key(body.items) || paid(ticket.payments) !== paid(body.payments)) {
    throw new HttpError(422, 'client_id_reused', 'Cet identifiant de vente a déjà servi pour une autre vente')
  }
  return ticket
}

const isDuplicateSale = (error: unknown) => (error as { constraint?: string }).constraint === 'tickets_store_client_key'

export const ticketsRouter = Router()

ticketsRouter.post('/tickets', async (req, res) => {
  const { employeeId, storeId } = authOf(res.locals)
  const body = createBody.parse(req.body)
  const { clientId, items } = body

  // Already recorded (the till resent it after losing the answer): same answer, nothing sold twice.
  const existing = await findByClientId(pool, storeId, clientId)
  if (existing) {
    res.status(200).json(assertSameSale(existing, body))
    return
  }

  const [status, ticket] = await withTransaction(async (db) => {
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
    const { rows: methodRows } = await db.query<Method>(
      'SELECT id, name, kind, rounding_step_cents, rounding_rule FROM payment_methods WHERE store_id = $1 AND active',
      [storeId],
    )
    // Lock the mobile payments used here, so another ticket cannot take the same one meanwhile.
    const intentIds = body.payments.flatMap((p) => ('intentId' in p ? [p.intentId] : []))
    const { rows: intentRows } = intentIds.length
      ? await db.query<Intent>(
          `SELECT i.id, i.method_id, i.status, i.amount_cents,
                  EXISTS (SELECT 1 FROM payments WHERE intent_id = i.id) AS used
           FROM payment_intents i WHERE i.store_id = $1 AND i.id = ANY($2::int[]) FOR UPDATE OF i`,
          [storeId, intentIds],
        )
      : { rows: [] }
    const { rows: paymentRows, roundingCents } = settle(
      totalCents,
      body.payments,
      new Map(methodRows.map((m) => [m.id, m])),
      new Map(intentRows.map((i) => [i.id, i])),
    )

    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO tickets (client_id, code, store_id, employee_id, total_cents, rounding_cents)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [clientId, newCode(), storeId, employeeId, totalCents, roundingCents],
    )
    const created = rows[0]!
    for (const p of paymentRows) {
      await db.query(
        `INSERT INTO payments (ticket_id, method_id, method_name, kind, amount_cents, tendered_cents, change_cents, intent_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [created.id, p.method.id, p.method.name, p.method.kind, p.amountCents, p.tenderedCents, p.changeCents, p.intentId],
      )
    }
    for (const item of items) {
      const product = byId.get(item.productId)!
      await db.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, product.id])
      await db.query(
        `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity) VALUES ($1, $2, $3, $4, $5)`,
        [created.id, product.id, product.name, product.price_cents, item.quantity],
      )
    }
    return [201, (await findByClientId(db, storeId, clientId))!] as const
  }).catch(async (error) => {
    // Two copies sent at the same moment: both passed the check above, the UNIQUE constraint let one through.
    // Backstop for the lock above: the UNIQUE constraint never lets one mobile payment pay two tickets.
    if ((error as { constraint?: string }).constraint === 'payments_intent_key') {
      throw new HttpError(409, 'payment_already_used', 'Ce paiement a déjà servi pour un autre ticket')
    }
    if (!isDuplicateSale(error)) throw error
    return [200, assertSameSale((await findByClientId(pool, storeId, clientId))!, body)] as const
  })
  res.status(status).json(ticket)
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

const cancelBody = z.object({ reason: z.string().trim().min(1).max(200) })

// Only a manager or the owner cancels a sale. The ticket stays, marked with who, when and why.
ticketsRouter.post('/tickets/:id/cancel', requireRole('manager'), async (req, res) => {
  const { employeeId, storeId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  const { reason } = cancelBody.parse(req.body)
  const cancelled = await withTransaction(async (db) => {
    // FOR UPDATE: two managers cancelling at once cannot both put the stock back.
    const { rows } = await db.query<{ status: string }>('SELECT status FROM tickets WHERE id = $1 AND store_id = $2 FOR UPDATE', [id, storeId])
    if (!rows[0]) throw new HttpError(404, 'ticket_not_found', 'Ticket introuvable')
    if (rows[0].status === 'cancelled') throw new HttpError(409, 'already_cancelled', 'Ce ticket est déjà annulé')
    // ponytail: money already taken (mobile money, card) is returned by hand; lot 6 (refund) records it.
    await db.query(
      `UPDATE products p SET stock = p.stock + ti.quantity FROM ticket_items ti WHERE ti.ticket_id = $1 AND ti.product_id = p.id`,
      [id],
    )
    const updated = await db.query(
      `UPDATE tickets SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3
       WHERE id = $1
       RETURNING id, status, cancelled_at AS "cancelledAt", cancelled_by AS "cancelledBy", cancel_reason AS "cancelReason"`,
      [id, employeeId, reason],
    )
    return updated.rows[0]
  })
  res.json(cancelled)
})

ticketsRouter.get('/reports', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const { from, to } = reportQuery.parse(req.query)
  if (from > to) throw new HttpError(400, 'invalid_range', 'La date de début doit précéder la date de fin')

  // Dates are calendar days in Haiti, inclusive on both ends.
  const { rows } = await pool.query<{ sold: string; cancelled: string; total: string; rate: string }>(
    `SELECT
       count(*) FILTER (WHERE t.status = 'completed') AS sold,
       count(*) FILTER (WHERE t.status = 'cancelled') AS cancelled,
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
    { soldCount: Number(row.sold), cancelledCount: Number(row.cancelled), totalCents: Number(row.total) },
    Number(row.rate),
  )
  res.json({ from, to, ...report })
})
