import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { cardProgress, createCustomer, customerConflict, customerName, customerPhone } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import {
  cardDesignSchema,
  cardNotFound,
  cardPinHmac,
  cardTokenSchema,
  hashCardToken,
  MAX_BALANCE_CENTS,
  moveBalance,
  newCardToken,
  parseNewPin,
} from '../payments/store-card.js'
import { returningShift, sellingShift } from '../shift.js'

export const storeCardsRouter = Router()

const SELECT_CARD = `SELECT k.id, k.customer_id AS "customerId", c.full_name AS "holderName", k.card_number AS "cardNumber", c.number AS "customerNumber", c.points AS "customerPoints", c.phone AS "customerPhone",
  k.design, k.balance_cents AS "balanceCents", k.status, k.created_at AS "createdAt"
  FROM store_cards k JOIN customers c ON c.id = k.customer_id`
const idOf = (params: Record<string, unknown>) => z.coerce.number().int().positive().parse(params.id)

// For a customer already known, or a new one written down at the same time.
const createBody = z
  .object({
    customerId: z.number().int().positive().optional(),
    holderName: customerName.optional(),
    phone: customerPhone,
    design: cardDesignSchema.optional(),
    offeredReason: z.string().trim().min(1).max(200).optional(), // gives a card the customer has not earned
  })
  .refine((b) => (b.customerId === undefined) !== (b.holderName === undefined), 'customerId or holderName')
const reasonBody = z.object({ reason: z.string().trim().min(1).max(200) })
const topUpBody = z.object({
  clientId: z.uuid(),
  amountCents: z.number().int().positive().max(MAX_BALANCE_CENTS),
  methodId: z.number().int().positive(),
})

// The till taps a card to show its balance. In the body, not the address: addresses end up in logs.
storeCardsRouter.post('/store-cards/lookup', async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { token } = z.object({ token: cardTokenSchema }).parse(req.body)
  const { rows } = await pool.query(`${SELECT_CARD} WHERE k.business_id = $1 AND k.token_hash = $2`, [businessId, hashCardToken(token)])
  if (!rows[0]) throw cardNotFound()
  res.json(rows[0])
})

// ponytail: the 200 latest cards; add pages when a shop has more.
storeCardsRouter.get('/store-cards', requireRole('manager'), async (_req, res) => {
  const { businessId } = authOf(res.locals)
  const [cards, totals] = await Promise.all([
    pool.query(`${SELECT_CARD} WHERE k.business_id = $1 ORDER BY k.id DESC LIMIT 200`, [businessId]),
    // Every card, blocked ones included: what is on them still belongs to the customers.
    pool.query<{ owed: string }>('SELECT coalesce(sum(balance_cents), 0) AS owed FROM store_cards WHERE business_id = $1', [businessId]),
  ])
  res.json({ cards: cards.rows, owedCents: Number(totals.rows[0]!.owed) })
})

storeCardsRouter.get('/store-cards/:id', requireRole('manager'), async (req, res) => {
  const id = idOf(req.params)
  const { rows } = await pool.query(`${SELECT_CARD} WHERE k.id = $1 AND k.business_id = $2`, [id, authOf(res.locals).businessId])
  if (!rows[0]) throw cardNotFound()
  const { rows: movements } = await pool.query(
    `SELECT m.id, m.kind, m.amount_cents AS "amountCents", m.balance_after_cents AS "balanceAfterCents", m.created_at AS "createdAt",
            e.full_name AS "employeeName", m.ticket_id AS "ticketId", t.code AS "ticketCode", m.reason,
            EXISTS (SELECT 1 FROM store_card_movements r WHERE r.reverses_id = m.id) AS reversed
     FROM store_card_movements m JOIN employees e ON e.id = m.employee_id LEFT JOIN tickets t ON t.id = m.ticket_id
     WHERE m.card_id = $1 ORDER BY m.id DESC LIMIT 50`,
    [id],
  )
  const { rows: events } = await pool.query(
    `SELECT v.id, v.kind, v.reason, v.created_at AS "createdAt", e.full_name AS "employeeName"
     FROM store_card_events v LEFT JOIN employees e ON e.id = v.employee_id WHERE v.card_id = $1 ORDER BY v.id DESC LIMIT 50`,
    [id],
  )
  res.json({ ...rows[0], movements, events })
})

// The code is returned once, to be written on the chip; afterwards only its hash exists.
storeCardsRouter.post('/store-cards', requireRight('customers'), async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { customerId, holderName, phone, design, offeredReason } = createBody.parse(req.body)
  const pin = parseNewPin(req.body)
  const token = newCardToken()
  const tokenHash = hashCardToken(token)
  const card = await withTransaction(async (db) => {
    const customer =
      holderName === undefined ? customerId! : await createCustomer(db, { businessId, employeeId, fullName: holderName, phone: phone ?? null })
    const { earned } = await cardProgress(db, businessId, customer)
    if (!earned && !offeredReason) throw new HttpError(409, 'card_not_earned', 'Ce client n’a pas encore droit à une carte')
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO store_cards (business_id, token_hash, customer_id, pin_hmac, design)
       VALUES ($1, $2, $3, $4, coalesce($5, (SELECT card_design FROM businesses WHERE id = $1))) RETURNING id`,
      [businessId, tokenHash, customer, cardPinHmac(tokenHash, pin), design ?? null],
    )
    const id = rows[0]!.id
    await db.query(`INSERT INTO store_card_events (card_id, kind, employee_id, reason) VALUES ($1, 'created', $2, $3)`, [
      id,
      employeeId,
      earned ? null : `Offerte : ${offeredReason}`.slice(0, 200),
    ])
    return (await db.query(`${SELECT_CARD} WHERE k.id = $1`, [id])).rows[0]
  })
    .catch(wordConflict({ store_cards_one_per_customer_key: ['customer_has_card', 'Ce client a déjà une carte'] }))
    .catch(customerConflict)
  res.status(201).json({ ...card, token })
})

storeCardsRouter.post('/store-cards/:id/top-ups', requireRight('customers'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const id = idOf(req.params)
  const { clientId, amountCents, methodId } = topUpBody.parse(req.body)
  const [status, balanceCents] = await withTransaction(async (db) => {
    // Locked, so a resent top-up waits for the first one and then finds it.
    const { rows } = await db.query<{ status: string }>('SELECT status FROM store_cards WHERE id = $1 AND business_id = $2 FOR UPDATE', [
      id,
      businessId,
    ])
    if (!rows[0]) throw cardNotFound()
    const { rows: done } = await db.query<{ amount_cents: number; method_id: number; balance_after_cents: number }>(
      'SELECT amount_cents, method_id, balance_after_cents FROM store_card_movements WHERE card_id = $1 AND client_id = $2',
      [id, clientId],
    )
    if (done[0]) {
      if (done[0].amount_cents !== amountCents || done[0].method_id !== methodId) {
        throw new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
      }
      return [200, done[0].balance_after_cents] as const
    }
    if (rows[0].status === 'blocked') throw new HttpError(409, 'card_blocked', 'Cette carte est bloquée')
    // Mobile money needs an accepted payment behind it, and a card cannot fill a card.
    const method = await db.query(
      `SELECT 1 FROM payment_methods WHERE id = $1 AND store_id = $2 AND active AND kind NOT IN ('mobile', 'store_card', 'points')`,
      [methodId, storeId],
    )
    if (!method.rowCount) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement introuvable pour une recharge')
    const shiftId = await sellingShift(db, storeId, employeeId)
    return [201, await moveBalance(db, { kind: 'top_up', cardId: id, amountCents, employeeId, storeId, shiftId, methodId, clientId })] as const
  })
  res.status(status).json({ id, balanceCents })
})

// A wrong amount, or cash that never came. Once only, and only while the money is still on the card.
storeCardsRouter.post('/store-cards/:id/top-ups/:topUpId/cancel', requireRight('customers'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const id = idOf(req.params)
  const topUpId = z.coerce.number().int().positive().parse(req.params.topUpId)
  const { reason } = reasonBody.parse(req.body)
  const balanceCents = await withTransaction(async (db) => {
    const { rows } = await db.query<{ amount_cents: number; shift_id: number | null }>(
      `SELECT m.amount_cents, m.shift_id FROM store_card_movements m JOIN store_cards c ON c.id = m.card_id
       WHERE m.id = $1 AND m.kind = 'top_up' AND c.id = $2 AND c.business_id = $3`,
      [topUpId, id, businessId],
    )
    if (!rows[0]) throw new HttpError(404, 'top_up_not_found', 'Recharge introuvable')
    return moveBalance(db, {
      kind: 'top_up_reversal',
      cardId: id,
      amountCents: -rows[0].amount_cents,
      employeeId,
      storeId,
      shiftId: await returningShift(db, storeId, employeeId, rows[0].shift_id),
      reversesId: topUpId,
      reason,
    })
  }).catch(wordConflict({ store_card_movements_reverses_id_key: ['already_cancelled', 'Cette recharge est déjà annulée'] }))
  res.json({ id, balanceCents })
})

/** Changes a card and writes down who did it and why. */
const changeCard = (
  id: number,
  businessId: number,
  employeeId: number,
  kind: 'blocked' | 'replaced',
  reason: string,
  set: string,
  values: unknown[],
) =>
  withTransaction(async (db) => {
    const { rows } = await db.query(`UPDATE store_cards SET ${set} WHERE id = $1 AND business_id = $2 RETURNING id`, [id, businessId, ...values])
    if (!rows[0]) throw cardNotFound()
    await db.query('INSERT INTO store_card_events (card_id, kind, employee_id, reason) VALUES ($1, $2, $3, $4)', [id, kind, employeeId, reason])
    return (await db.query(`${SELECT_CARD} WHERE k.id = $1`, [id])).rows[0]
  })

storeCardsRouter.post('/store-cards/:id/block', requireRight('customers'), async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { reason } = reasonBody.parse(req.body)
  res.json(await changeCard(idOf(req.params), businessId, employeeId, 'blocked', reason, `status = 'blocked'`, []))
})

// Lost card, damaged chip or forgotten PIN: a new code and a new PIN for the same balance. The old chip stops working.
storeCardsRouter.post('/store-cards/:id/replace', requireRight('customers'), async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { reason } = reasonBody.parse(req.body)
  const pin = parseNewPin(req.body)
  const token = newCardToken()
  const tokenHash = hashCardToken(token)
  // A new plastic card, so a new printed number: the lost one can be told apart if it comes back.
  const set = `card_number = DEFAULT, token_hash = $3, pin_hmac = $4, pin_failures = 0, pinless_cents = 0, status = 'active'`
  const card = await changeCard(idOf(req.params), businessId, employeeId, 'replaced', reason, set, [tokenHash, cardPinHmac(tokenHash, pin)])
  res.json({ ...card, token })
})
