import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { config } from '../config.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'

/** From this amount the customer types the card's PIN; below it, a tap is enough. */
export const PIN_FROM_CENTS = 100_000 // 1 000 HTG
export const MAX_BALANCE_CENTS = 5_000_000 // 50 000 HTG
const MAX_PIN_FAILURES = 5

// 128 random bits: impossible to guess, short enough for the smallest NFC tag.
// ponytail: a chip that only stores a code can be copied by whoever holds it; a signing chip (NTAG 424 DNA) is the upgrade.
export const newCardToken = () => randomBytes(16).toString('base64url')
export const cardTokenSchema = z.string().regex(/^[\w-]{22}$/, 'Carte illisible')
export const hashCardToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const cardPinHmac = (tokenHash: string, pin: string) => createHmac('sha256', config.pinSecret).update(`card:${tokenHash}:${pin}`).digest('hex')

type Card = { id: number; token_hash: string; pin_hmac: string; status: string }

export const cardNotFound = () => new HttpError(404, 'card_not_found', 'Cette carte n’est pas connue dans ce magasin')
const cardBlocked = () => new HttpError(409, 'card_blocked', 'Cette carte est bloquée')

/**
 * Finds the tapped card and checks its PIN when the amount asks for it. Runs before the sale's transaction:
 * a failed try must stay counted even though the sale is rolled back.
 */
export async function authorizeCard(storeId: number, token: string, amountCents: number, pin: string | undefined): Promise<number> {
  const { rows } = await pool.query<Card>('SELECT id, token_hash, pin_hmac, status FROM store_cards WHERE store_id = $1 AND token_hash = $2', [
    storeId,
    hashCardToken(token),
  ])
  const card = rows[0]
  if (!card) throw cardNotFound()
  if (card.status === 'blocked') throw cardBlocked()
  if (amountCents < PIN_FROM_CENTS) return card.id
  if (pin === undefined) throw new HttpError(422, 'card_pin_required', 'Le client doit taper le PIN de sa carte')

  // Each try is counted before it is checked, so tries sent together cannot share one count.
  const counted = await pool.query(
    'UPDATE store_cards SET pin_failures = pin_failures + 1 WHERE id = $1 AND pin_failures < $2 RETURNING pin_failures',
    [card.id, MAX_PIN_FAILURES],
  )
  if (!counted.rowCount) throw cardBlocked()
  if (timingSafeEqual(Buffer.from(card.pin_hmac, 'hex'), Buffer.from(cardPinHmac(card.token_hash, pin), 'hex'))) {
    await pool.query('UPDATE store_cards SET pin_failures = 0 WHERE id = $1', [card.id])
    return card.id
  }
  if (counted.rows[0].pin_failures >= MAX_PIN_FAILURES) {
    await pool.query(`UPDATE store_cards SET status = 'blocked' WHERE id = $1`, [card.id])
    throw new HttpError(409, 'card_blocked', 'Trop de PIN incorrects : la carte est bloquée')
  }
  throw new HttpError(401, 'card_pin_invalid', 'PIN de la carte incorrect')
}

type Movement = {
  cardId: number
  amountCents: number // negative when the customer spends
  employeeId: number
} & ({ kind: 'payment' | 'refund' | 'cancel'; ticketId: number } | { kind: 'top_up'; methodId: number; clientId: string })

/** The only place that changes a balance: the balance and its movement are written together. */
export async function moveBalance(db: pg.PoolClient, move: Movement): Promise<number> {
  // One statement, so two taps at once cannot both spend the same money.
  const { rows } = await db.query<{ balance_cents: number }>(
    `UPDATE store_cards SET balance_cents = balance_cents + $2
     WHERE id = $1 AND balance_cents + $2 >= 0 AND ($3 <> 'payment' OR status = 'active') AND ($3 <> 'top_up' OR balance_cents + $2 <= $4)
     RETURNING balance_cents`,
    [move.cardId, move.amountCents, move.kind, MAX_BALANCE_CENTS],
  )
  const balance = rows[0]?.balance_cents
  if (balance === undefined) {
    if (move.kind === 'top_up') throw new HttpError(422, 'card_balance_limit', 'Une carte ne peut pas dépasser 50 000 HTG')
    const { rows: cards } = await db.query<{ status: string }>('SELECT status FROM store_cards WHERE id = $1', [move.cardId])
    if (cards[0]?.status === 'blocked') throw cardBlocked()
    throw new HttpError(422, 'card_balance_insufficient', 'Solde de la carte insuffisant')
  }
  const topUp = move.kind === 'top_up' ? move : undefined
  await db.query(
    `INSERT INTO store_card_movements (card_id, kind, amount_cents, balance_after_cents, employee_id, ticket_id, method_id, client_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      move.cardId,
      move.kind,
      move.amountCents,
      balance,
      move.employeeId,
      move.kind === 'top_up' ? null : move.ticketId,
      topUp?.methodId,
      topUp?.clientId,
    ],
  )
  return balance
}
