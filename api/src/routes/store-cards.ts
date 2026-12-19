import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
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

const COLUMNS = `id, holder_name AS "holderName", card_number AS "cardNumber", customer_number AS "customerNumber", design,
  balance_cents AS "balanceCents", status, created_at AS "createdAt"`
const idOf = (params: Record<string, unknown>) => z.coerce.number().int().positive().parse(params.id)

const createBody = z.object({ holderName: z.string().trim().min(1).max(60), design: cardDesignSchema.optional() })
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
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE business_id = $1 AND token_hash = $2`, [
    businessId,
    hashCardToken(token),
  ])
  if (!rows[0]) throw cardNotFound()
  res.json(rows[0])
})

// ponytail: the 200 latest cards; add pages when a shop has more.
storeCardsRouter.get('/store-cards', requireRole('manager'), async (_req, res) => {
  const { businessId } = authOf(res.locals)
  const [cards, totals] = await Promise.all([
    pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE business_id = $1 ORDER BY id DESC LIMIT 200`, [businessId]),
    // Every card, blocked ones included: what is on them still belongs to the customers.
    pool.query<{ owed: string }>('SELECT coalesce(sum(balance_cents), 0) AS owed FROM store_cards WHERE business_id = $1', [businessId]),
  ])
  res.json({ cards: cards.rows, owedCents: Number(totals.rows[0]!.owed) })
})

storeCardsRouter.get('/store-cards/:id', requireRole('manager'), async (req, res) => {
  const id = idOf(req.params)
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE id = $1 AND business_id = $2`, [id, authOf(res.locals).businessId])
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
storeCardsRouter.post('/store-cards', requireRole('manager'), async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { holderName, design } = createBody.parse(req.body)
  const pin = parseNewPin(req.body)
  const token = newCardToken()
  const tokenHash = hashCardToken(token)
  const card = await withTransaction(async (db) => {
    // Two cards created at the same moment wait for each other here, so they never take the same customer number.
    await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE', [businessId])
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO store_cards (business_id, token_hash, holder_name, pin_hmac, design, customer_number)
       VALUES ($1, $2, $3, $4, coalesce($5, (SELECT card_design FROM businesses WHERE id = $1)),
               (SELECT coalesce(max(customer_number), 0) + 1 FROM store_cards WHERE business_id = $1)) RETURNING ${COLUMNS}`,
      [businessId, tokenHash, holderName, cardPinHmac(tokenHash, pin), design ?? null],
    )
    await db.query(`INSERT INTO store_card_events (card_id, kind, employee_id) VALUES ($1, 'created', $2)`, [rows[0]!.id, employeeId])
    return rows[0]
  })
  res.status(201).json({ ...card, token })
})

storeCardsRouter.post('/store-cards/:id/top-ups', requireRole('manager'), async (req, res) => {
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
      `SELECT 1 FROM payment_methods WHERE id = $1 AND store_id = $2 AND active AND kind NOT IN ('mobile', 'store_card')`,
      [methodId, storeId],
    )
    if (!method.rowCount) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement introuvable pour une recharge')
    const shiftId = await sellingShift(db, storeId, employeeId)
    return [201, await moveBalance(db, { kind: 'top_up', cardId: id, amountCents, employeeId, storeId, shiftId, methodId, clientId })] as const
  })
  res.status(status).json({ id, balanceCents })
})

// A wrong amount, or cash that never came. Once only, and only while the money is still on the card.
storeCardsRouter.post('/store-cards/:id/top-ups/:topUpId/cancel', requireRole('manager'), async (req, res) => {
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
    const { rows } = await db.query(`UPDATE store_cards SET ${set} WHERE id = $1 AND business_id = $2 RETURNING ${COLUMNS}`, [
      id,
      businessId,
      ...values,
    ])
    if (!rows[0]) throw cardNotFound()
    await db.query('INSERT INTO store_card_events (card_id, kind, employee_id, reason) VALUES ($1, $2, $3, $4)', [id, kind, employeeId, reason])
    return rows[0]
  })

storeCardsRouter.post('/store-cards/:id/block', requireRole('manager'), async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { reason } = reasonBody.parse(req.body)
  res.json(await changeCard(idOf(req.params), businessId, employeeId, 'blocked', reason, `status = 'blocked'`, []))
})

// Lost card, damaged chip or forgotten PIN: a new code and a new PIN for the same balance. The old chip stops working.
storeCardsRouter.post('/store-cards/:id/replace', requireRole('manager'), async (req, res) => {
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
