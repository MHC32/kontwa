import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { pinSchema } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'

// The rules and the attacks they answer are in api/STORE_CARDS.md.

/** The card collection. The database checks the same list, and the back-office draws it. */
export const cardDesignSchema = z.enum(['auvan', 'gwo-k', 'soley', 'panyen', 'madras', 'taptap', 'lanme', 'bannann'])

export const MAX_BALANCE_CENTS = 5_000_000 // 50 000 HTG
const MAX_PIN_FAILURES = 5

// 128 random bits: impossible to guess, short enough for the smallest NFC tag.
// ponytail: a chip that only stores a code can be copied by whoever holds it; a signing chip (NTAG 424 DNA) is the upgrade.
export const newCardToken = () => randomBytes(16).toString('base64url')
export const cardTokenSchema = z.string().regex(/^[\w-]{22}$/, 'Carte illisible')
export const hashCardToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const cardPinHmac = (tokenHash: string, pin: string) => createHmac('sha256', config.pinSecret).update(`card:${tokenHash}:${pin}`).digest('hex')

/** A thief has five tries: the PINs everyone tries first are refused. */
export function parseNewPin(body: unknown): string {
  const { pin } = z.object({ pin: pinSchema }).parse(body)
  if (/^(\d)\1{3}$/.test(pin) || pin === '1234')
    throw new HttpError(422, 'pin_too_simple', 'Ce PIN est trop facile à deviner, choisissez-en un autre')
  return pin
}

export const cardNotFound = () => new HttpError(404, 'card_not_found', 'Cette carte n’est pas connue dans ce magasin')
const cardBlocked = () => new HttpError(409, 'card_blocked', 'Cette carte est bloquée')

/** `phoneTap`: read from the customer's phone, for one sale (customer-phones.ts). */
export type Tap = { cardId: number; customerId: number; tokenHash: string; pinChecked: boolean; phoneTap: string | null }

/**
 * Finds the tapped card and checks the PIN if one was typed. Runs before the sale's transaction:
 * a failed try must stay counted even though the sale is rolled back.
 */
export async function readTap(businessId: number, token: string, pin: string | undefined): Promise<Tap> {
  const tapped = hashCardToken(token)
  const { rows } = await pool.query<{ id: number; customer_id: number; pin_hmac: string; status: string; token_hash: string }>(
    `SELECT id, customer_id, pin_hmac, status, token_hash FROM store_cards WHERE business_id = $1
       AND (token_hash = $2 OR customer_id = (SELECT customer_id FROM phone_taps WHERE token_hash = $2 AND expires_at > now()))`,
    [businessId, tapped],
  )
  const card = rows[0]
  if (!card) throw cardNotFound()
  const tokenHash = card.token_hash
  const phoneTap = tokenHash === tapped ? null : tapped
  if (card.status === 'blocked') throw cardBlocked()
  if (pin === undefined) return { cardId: card.id, customerId: card.customer_id, tokenHash, pinChecked: false, phoneTap }

  // Each try is counted before it is checked, so tries sent together cannot share one count.
  const counted = await pool.query<{ pin_failures: number }>(
    'UPDATE store_cards SET pin_failures = pin_failures + 1 WHERE id = $1 AND token_hash = $2 AND pin_failures < $3 RETURNING pin_failures',
    [card.id, tokenHash, MAX_PIN_FAILURES],
  )
  if (!counted.rows[0]) throw cardBlocked()
  if (timingSafeEqual(Buffer.from(card.pin_hmac, 'hex'), Buffer.from(cardPinHmac(tokenHash, pin), 'hex'))) {
    await pool.query('UPDATE store_cards SET pin_failures = 0 WHERE id = $1 AND token_hash = $2', [card.id, tokenHash])
    return { cardId: card.id, customerId: card.customer_id, tokenHash, pinChecked: true, phoneTap }
  }
  if (counted.rows[0].pin_failures < MAX_PIN_FAILURES) throw new HttpError(401, 'card_pin_invalid', 'PIN de la carte incorrect')
  await withTransaction(async (db) => {
    await db.query(`UPDATE store_cards SET status = 'blocked' WHERE id = $1 AND token_hash = $2`, [card.id, tokenHash])
    await db.query(`INSERT INTO store_card_events (card_id, kind) VALUES ($1, 'pin_blocked')`, [card.id])
  })
  throw new HttpError(409, 'card_blocked', 'Trop de PIN incorrects : la carte est bloquée')
}

/** Pays with a tapped card, inside the sale's transaction. Everything is checked again under the card's lock. */
export async function chargeCard(db: pg.PoolClient, tap: Tap, sale: { amountCents: number; employeeId: number; storeId: number; ticketId: number }) {
  // The token again: a card replaced since the tap no longer pays.
  const { rows } = await db.query<{ status: string; pinless_cents: number; pin_from: number; pinless_max: number }>(
    `SELECT c.status, c.pinless_cents, b.card_pin_from_cents AS pin_from, b.card_pinless_max_cents AS pinless_max
     FROM store_cards c JOIN businesses b ON b.id = c.business_id WHERE c.id = $1 AND c.token_hash = $2 FOR UPDATE OF c`,
    [tap.cardId, tap.tokenHash],
  )
  const card = rows[0]
  if (!card) throw cardNotFound()
  if (card.status === 'blocked') throw cardBlocked()
  if (tap.phoneTap) {
    const once = await db.query(
      'UPDATE phone_taps SET ticket_id = $2 WHERE token_hash = $1 AND ticket_id IS NULL AND store_id = $3 AND expires_at > now()',
      [tap.phoneTap, sale.ticketId, sale.storeId],
    )
    if (!once.rowCount) throw new HttpError(409, 'phone_code_used', 'Relisez le téléphone du client : ce code a déjà servi')
  }
  const pinless = card.pinless_cents + sale.amountCents
  if (!tap.pinChecked && (sale.amountCents >= card.pin_from || pinless > card.pinless_max)) {
    throw new HttpError(422, 'card_pin_required', 'Le client doit taper le PIN de sa carte')
  }
  await db.query('UPDATE store_cards SET pinless_cents = $2 WHERE id = $1', [tap.cardId, tap.pinChecked ? 0 : pinless])
  await moveBalance(db, { kind: 'payment', cardId: tap.cardId, ...sale, amountCents: -sale.amountCents })
}

type Movement = {
  cardId: number
  amountCents: number // negative when money leaves the card
  employeeId: number
  storeId: number // the shop where it happens: the card works in all of them
  shiftId?: number | null // the drawer, when cash pays for a top-up or is given back
} & (
  | { kind: 'payment' | 'refund' | 'cancel'; ticketId: number }
  | { kind: 'top_up'; methodId: number; clientId: string }
  | { kind: 'top_up_reversal'; reversesId: number; reason: string }
)

/** The only place that changes a balance: the balance and its movement are written together. */
export async function moveBalance(db: pg.PoolClient, move: Movement): Promise<number> {
  // One statement, so two operations at once cannot both use the same money.
  // Money given back by the shop may pass the limit: refusing it would keep the customer's money.
  const { rows } = await db.query<{ balance_cents: number }>(
    `UPDATE store_cards SET balance_cents = balance_cents + $2
     WHERE id = $1 AND balance_cents + $2 >= 0 AND ($3 <> 'top_up' OR balance_cents + $2 <= $4)
     RETURNING balance_cents`,
    [move.cardId, move.amountCents, move.kind, MAX_BALANCE_CENTS],
  )
  const balance = rows[0]?.balance_cents
  if (balance === undefined) {
    if (move.kind === 'top_up') throw new HttpError(422, 'card_balance_limit', 'Une carte ne peut pas dépasser 50 000 HTG')
    if (move.kind === 'top_up_reversal') throw new HttpError(422, 'card_balance_insufficient', 'Le client a déjà dépensé cet argent')
    throw new HttpError(422, 'card_balance_insufficient', 'Solde de la carte insuffisant')
  }
  await db.query(
    `INSERT INTO store_card_movements
       (card_id, kind, amount_cents, balance_after_cents, employee_id, ticket_id, method_id, client_id, reverses_id, reason, store_id, shift_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      move.cardId,
      move.kind,
      move.amountCents,
      balance,
      move.employeeId,
      'ticketId' in move ? move.ticketId : null,
      move.kind === 'top_up' ? move.methodId : null,
      move.kind === 'top_up' ? move.clientId : null,
      move.kind === 'top_up_reversal' ? move.reversesId : null,
      move.kind === 'top_up_reversal' ? move.reason : null,
      move.storeId,
      move.shiftId ?? null,
    ],
  )
  return balance
}
