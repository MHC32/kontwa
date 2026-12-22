import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { assertNotLocked, countAttempt } from '../attempts.js'
import { authOf, hashToken, pinSchema, requireRight } from '../auth.js'
import { cleanLinkCode, newLinkCode, phoneIn, phoneOf, phoneSecret, readPhone, requirePhone, tellCustomer } from '../customer-phones.js'
import { customerNotFound } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { cardTokenSchema } from '../payments/store-card.js'
import { vouchFor, whoIsPresent } from '../points.js'

const LINK_MINUTES = 15
const PAGE = 30
const idOf = (params: Record<string, unknown>) => z.coerce.number().int().positive().parse(params.id)

// ---- At the shop, behind requireAuth ----

export const customerPhonesRouter = Router()

// Whoever links a phone can spend for the customer: the customer is read at the counter, or a person who may change points answers.
customerPhonesRouter.post('/customers/:id/phone-link', async (req, res) => {
  const me = authOf(res.locals)
  const { businessId, employeeId } = me
  const id = idOf(req.params)
  const { customerToken, approverPin } = z
    .object({ customerToken: cardTokenSchema.optional(), approverPin: pinSchema.optional() })
    .parse(req.body ?? {})
  const read = customerToken ? await whoIsPresent(me, customerToken) : null
  await vouchFor(me, id, read?.customerId, approverPin)
  const code = newLinkCode()
  const { rows } = await pool.query<{ expiresAt: Date }>(
    `INSERT INTO phone_link_codes (customer_id, code_hash, created_by, expires_at)
     SELECT id, $3, $4, now() + $5 * interval '1 minute' FROM customers WHERE id = $1 AND business_id = $2
     ON CONFLICT (customer_id) DO UPDATE SET code_hash = $3, created_by = $4, expires_at = EXCLUDED.expires_at
     RETURNING expires_at AS "expiresAt"`,
    [id, businessId, hashToken(code), employeeId, LINK_MINUTES],
  )
  if (!rows[0]) throw customerNotFound()
  res.status(201).json({ code, expiresAt: rows[0].expiresAt })
})

// Lost or stolen: the phone stops paying at once.
customerPhonesRouter.delete('/customers/:id/phone-link', requireRight('customers'), async (req, res) => {
  await pool.query('DELETE FROM customer_phone_links l USING customers c WHERE l.customer_id = $1 AND c.id = l.customer_id AND c.business_id = $2', [
    idOf(req.params),
    authOf(res.locals).businessId,
  ])
  res.status(204).end()
})

/** The till reads a customer's phone, by NFC or by its QR code. The answer looks like a card's, with who holds it. */
customerPhonesRouter.post('/phone-taps', async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { code } = z.object({ code: z.string().max(60) }).parse(req.body)
  const tap = await readPhone(code, { businessId, storeId })
  const { rows } = await pool.query(
    `SELECT c.id AS "customerId", c.full_name AS "holderName", c.points AS "customerPoints", k.id, k.design, k.balance_cents AS "balanceCents", k.status
     FROM customers c LEFT JOIN store_cards k ON k.customer_id = c.id WHERE c.id = $1`,
    [tap.customerId],
  )
  res.json({ ...rows[0], token: tap.token, usePoints: tap.usePoints })
})

// ---- On the customer's phone, before requireAuth ----

export const customerAppRouter = Router()

/** The code given by the shop. A phone already linked elsewhere sends its token: the shop is added to it. */
customerAppRouter.post('/link', async (req, res) => {
  const code = cleanLinkCode(z.object({ code: z.string().max(40) }).parse(req.body).code)
  const key = `link:${req.ip}`
  await assertNotLocked(key)
  const known = await phoneOf(req.headers.authorization)
  const token = known ? null : randomBytes(32).toString('base64url')
  const linked = await withTransaction(async (db) => {
    const { rows } = await db.query<{ customer_id: number; business_id: number; created_by: number }>(
      `DELETE FROM phone_link_codes l USING customers c WHERE l.code_hash = $1 AND l.expires_at > now() AND c.id = l.customer_id
       RETURNING l.customer_id, c.business_id, l.created_by`,
      [hashToken(code)],
    )
    const link = rows[0]
    if (!link) return null
    const phoneId =
      known?.id ??
      (await db.query<{ id: number }>('INSERT INTO customer_phones (token_hash) VALUES ($1) RETURNING id', [hashToken(token!)])).rows[0]!.id
    // Another customer of the same business on this phone would make its code ambiguous: the last one linked stays.
    await db.query(
      `DELETE FROM customer_phone_links l USING customers c
       WHERE l.phone_id = $1 AND c.id = l.customer_id AND c.business_id = $2 AND c.id <> $3`,
      [phoneId, link.business_id, link.customer_id],
    )
    const { rows: before } = await db.query<{ phone_id: number }>('SELECT phone_id FROM customer_phone_links WHERE customer_id = $1 FOR UPDATE', [
      link.customer_id,
    ])
    await db.query(
      `INSERT INTO customer_phone_links (customer_id, phone_id, linked_by) VALUES ($1, $2, $3)
       ON CONFLICT (customer_id) DO UPDATE SET phone_id = $2, linked_by = $3, linked_at = now()`,
      [link.customer_id, phoneId, link.created_by],
    )
    // The phone just cut off is told: its owner may not be the one who linked the other.
    const old = before[0]?.phone_id
    if (old && old !== phoneId) {
      const text = 'Votre compte vient d’être lié à un autre téléphone. Si ce n’est pas vous, prévenez le magasin.'
      await tellCustomer(db, { customerId: link.customer_id, phoneId: old, tag: 'link', text })
    }
    return phoneId
  })
  if (linked === null) {
    await countAttempt(key, 10)
    throw new HttpError(404, 'link_code_invalid', 'Ce code n’est pas valable. Demandez-en un nouveau au magasin')
  }
  const tokenHash = known?.tokenHash ?? hashToken(token!)
  res.status(201).json({ phoneId: linked, token, secret: phoneSecret(tokenHash), now: Date.now() })
})

customerAppRouter.use(requirePhone)

customerAppRouter.get('/me', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id AS "customerId", c.full_name AS "fullName", c.points, b.name AS "businessName", b.points_rate AS "pointsRate",
            (SELECT s.logo_id FROM stores s WHERE s.business_id = b.id AND s.logo_id IS NOT NULL ORDER BY s.id LIMIT 1) AS "logoId",
            coalesce(k.design, b.card_design) AS design, k.card_number AS "cardNumber", k.balance_cents AS "balanceCents", k.status AS "cardStatus"
     FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id JOIN businesses b ON b.id = c.business_id
     LEFT JOIN store_cards k ON k.customer_id = c.id WHERE l.phone_id = $1 ORDER BY c.points DESC, c.id`,
    [phoneIn(res.locals).id],
  )
  // The clock too: a phone that is late would show codes nobody accepts.
  res.json({ shops: rows, now: Date.now() })
})

/** What was bought in every shop linked to this phone, the newest first, and the month so far. */
customerAppRouter.get('/purchases', async (req, res) => {
  const { before } = z.object({ before: z.coerce.number().int().positive().optional() }).parse(req.query)
  const phone = phoneIn(res.locals).id
  const MINE = `t.customer_id IN (SELECT customer_id FROM customer_phone_links WHERE phone_id = $1) AND t.status = 'completed'`
  const [list, month] = await Promise.all([
    pool.query(
      `SELECT t.id, t.code, t.kind, t.total_cents AS "totalCents", t.created_at AS "createdAt", s.name AS "storeName", s.address, s.logo_id AS "logoId",
              (SELECT coalesce(sum(m.points), 0)::int FROM point_movements m WHERE m.ticket_id = t.id) AS points
       FROM tickets t JOIN stores s ON s.id = t.store_id WHERE ${MINE} AND ($2::int IS NULL OR t.id < $2) ORDER BY t.id DESC LIMIT ${PAGE}`,
      [phone, before ?? null],
    ),
    pool.query(
      `SELECT coalesce(sum(CASE WHEN t.kind = 'sale' THEN t.total_cents ELSE -t.total_cents END), 0)::float AS "totalCents",
              coalesce(sum(CASE WHEN t.kind = 'sale' THEN t.points_earned ELSE -t.points_earned END), 0)::int AS "pointsEarned"
       FROM tickets t WHERE ${MINE}
         AND t.created_at >= date_trunc('month', now() AT TIME ZONE 'America/Port-au-Prince') AT TIME ZONE 'America/Port-au-Prince'`,
      [phone],
    ),
  ])
  res.json({ purchases: list.rows, month: month.rows[0] })
})

// Null: the customer no longer wants them.
customerAppRouter.put('/push-token', async (req, res) => {
  const { token } = z.object({ token: z.string().min(20).max(4096).nullable() }).parse(req.body)
  await withTransaction(async (db) => {
    await db.query('UPDATE customer_phones SET push_token = NULL WHERE push_token = $1', [token])
    await db.query('UPDATE customer_phones SET push_token = $2 WHERE id = $1', [phoneIn(res.locals).id, token])
  })
  res.status(204).end()
})

// The customer changes phone, or lends this one: nothing of theirs stays on it.
customerAppRouter.delete('/phone', async (_req, res) => {
  await pool.query('DELETE FROM customer_phones WHERE id = $1', [phoneIn(res.locals).id])
  res.status(204).end()
})
