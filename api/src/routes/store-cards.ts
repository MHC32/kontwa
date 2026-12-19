import { Router } from 'express'
import { z } from 'zod'
import { authOf, pinSchema, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { cardNotFound, cardPinHmac, cardTokenSchema, hashCardToken, MAX_BALANCE_CENTS, moveBalance, newCardToken } from '../payments/store-card.js'

export const storeCardsRouter = Router()

const COLUMNS = 'id, holder_name AS "holderName", balance_cents AS "balanceCents", status, created_at AS "createdAt"'
const idOf = (params: Record<string, unknown>) => z.coerce.number().int().positive().parse(params.id)

const createBody = z.object({ holderName: z.string().trim().min(1).max(60), pin: pinSchema })
const topUpBody = z.object({
  clientId: z.uuid(),
  amountCents: z.number().int().positive().max(MAX_BALANCE_CENTS),
  methodId: z.number().int().positive(),
})

// The till taps a card to show its balance. In the body, not the address: addresses end up in logs.
storeCardsRouter.post('/store-cards/lookup', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { token } = z.object({ token: cardTokenSchema }).parse(req.body)
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE store_id = $1 AND token_hash = $2`, [storeId, hashCardToken(token)])
  if (!rows[0]) throw cardNotFound()
  res.json(rows[0])
})

// ponytail: the 200 latest cards; add pages when a shop has more.
storeCardsRouter.get('/store-cards', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const [cards, totals] = await Promise.all([
    pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE store_id = $1 ORDER BY id DESC LIMIT 200`, [storeId]),
    // Every card, blocked ones included: what is on them still belongs to the customers.
    pool.query<{ owed: string }>('SELECT coalesce(sum(balance_cents), 0) AS owed FROM store_cards WHERE store_id = $1', [storeId]),
  ])
  res.json({ cards: cards.rows, owedCents: Number(totals.rows[0]!.owed) })
})

storeCardsRouter.get('/store-cards/:id', requireRole('manager'), async (req, res) => {
  const id = idOf(req.params)
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM store_cards WHERE id = $1 AND store_id = $2`, [id, authOf(res.locals).storeId])
  if (!rows[0]) throw cardNotFound()
  const { rows: movements } = await pool.query(
    `SELECT m.id, m.kind, m.amount_cents AS "amountCents", m.balance_after_cents AS "balanceAfterCents", m.created_at AS "createdAt",
            e.full_name AS "employeeName", m.ticket_id AS "ticketId", t.code AS "ticketCode"
     FROM store_card_movements m JOIN employees e ON e.id = m.employee_id LEFT JOIN tickets t ON t.id = m.ticket_id
     WHERE m.card_id = $1 ORDER BY m.id DESC LIMIT 50`,
    [id],
  )
  res.json({ ...rows[0], movements })
})

// The code is returned once, to be written on the chip; afterwards only its hash exists.
storeCardsRouter.post('/store-cards', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { holderName, pin } = createBody.parse(req.body)
  const token = newCardToken()
  const tokenHash = hashCardToken(token)
  const { rows } = await pool.query(
    `INSERT INTO store_cards (store_id, token_hash, holder_name, pin_hmac) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [storeId, tokenHash, holderName, cardPinHmac(tokenHash, pin)],
  )
  res.status(201).json({ ...rows[0], token })
})

storeCardsRouter.post('/store-cards/:id/top-ups', requireRole('manager'), async (req, res) => {
  const { storeId, employeeId } = authOf(res.locals)
  const id = idOf(req.params)
  const { clientId, amountCents, methodId } = topUpBody.parse(req.body)
  const [status, balanceCents] = await withTransaction(async (db) => {
    // Locked, so a resent top-up waits for the first one and then finds it.
    const { rows } = await db.query<{ status: string }>('SELECT status FROM store_cards WHERE id = $1 AND store_id = $2 FOR UPDATE', [id, storeId])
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
    return [201, await moveBalance(db, { kind: 'top_up', cardId: id, amountCents, employeeId, methodId, clientId })] as const
  })
  res.status(status).json({ id, balanceCents })
})

storeCardsRouter.post('/store-cards/:id/block', requireRole('manager'), async (req, res) => {
  const { rows } = await pool.query(`UPDATE store_cards SET status = 'blocked' WHERE id = $1 AND store_id = $2 RETURNING ${COLUMNS}`, [
    idOf(req.params),
    authOf(res.locals).storeId,
  ])
  if (!rows[0]) throw cardNotFound()
  res.json(rows[0])
})

// Lost card, damaged chip or forgotten PIN: a new code and a new PIN for the same balance. The old chip stops working.
storeCardsRouter.post('/store-cards/:id/replace', requireRole('manager'), async (req, res) => {
  const { pin } = z.object({ pin: pinSchema }).parse(req.body)
  const token = newCardToken()
  const tokenHash = hashCardToken(token)
  const { rows } = await pool.query(
    `UPDATE store_cards SET token_hash = $3, pin_hmac = $4, pin_failures = 0, status = 'active' WHERE id = $1 AND store_id = $2 RETURNING ${COLUMNS}`,
    [idOf(req.params), authOf(res.locals).storeId, tokenHash, cardPinHmac(tokenHash, pin)],
  )
  if (!rows[0]) throw cardNotFound()
  res.json({ ...rows[0], token })
})
