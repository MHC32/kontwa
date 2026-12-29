import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import type pg from 'pg'
import { hashToken } from './auth.js'
import { config } from './config.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'
import { hashCardToken, newCardToken } from './payments/store-card.js'

// The rules and the attacks they answer are in api/STORE_CARDS.md.

export const WINDOW_SECONDS = 30
const TAP_MINUTES = 5 // the time to type a PIN and to give up

/**
 * What the phone signs its codes with. Never stored: it is worked out from the token's hash and a key that is not in the
 * database, so whoever steals the database cannot pay.
 */
export const phoneSecret = (tokenHash: string) => createHmac('sha256', config.pinSecret).update(`phone:${tokenHash}`).digest('base64url')

/** The code of one window of thirty seconds. The phone does the same (mobile/src/lib/pay-code.ts), so it can pay without a network. */
export function payCode(phoneId: number, secret: string, window: number, usePoints: boolean): string {
  const said = `${phoneId}.${usePoints ? 1 : 0}`
  return `KW1.${said}.${createHmac('sha256', secret).update(`pay:${said}:${window}`).digest('base64url').slice(0, 22)}`
}
const PAY_CODE = /^KW1\.([1-9]\d{0,8})\.([01])\.([\w-]{22})$/

const unreadable = () => new HttpError(404, 'phone_code_unknown', 'Ce code n’est pas reconnu. Demandez au client d’ouvrir « Payer » dans Kontwa')
const tooOld = () => new HttpError(409, 'phone_code_used', 'Ce code a expiré ou déjà servi. Attendez le suivant, il change toutes les 30 secondes')

export type PhoneTap = { token: string; usePoints: boolean; customerId: number }

/** Reads the code of a phone, once. What comes back pays like a card's own code, for one sale in this shop. */
export async function readPhone(code: string, till: { businessId: number; storeId: number }, now = Date.now()): Promise<PhoneTap> {
  const [, id, points] = PAY_CODE.exec(code) ?? []
  if (!id) throw unreadable()
  const phoneId = Number(id)
  const usePoints = points === '1'
  const { rows } = await pool.query<{ token_hash: string; customer_id: number | null; blocked: boolean }>(
    `SELECT p.token_hash, p.blocked_at IS NOT NULL AS blocked, (SELECT l.customer_id FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id
                           WHERE l.phone_id = p.id AND c.business_id = $2) AS customer_id
     FROM customer_phones p WHERE p.id = $1`,
    [phoneId, till.businessId],
  )
  const phone = rows[0]
  if (!phone) throw unreadable()

  // One window on each side: a phone's clock is never exactly right.
  const current = Math.floor(now / 1000 / WINDOW_SECONDS)
  const secret = phoneSecret(phone.token_hash)
  const same = (window: number) => timingSafeEqual(Buffer.from(code), Buffer.from(payCode(phoneId, secret, window, usePoints)))
  const window = [current, current - 1, current + 1].find(same)
  if (window === undefined) throw tooOld()
  // Only now, with a true code: a guess tells nothing about who is a customer where.
  if (phone.blocked) throw phoneBlocked() // the code is made on the phone, offline: the block must hold here too
  if (!phone.customer_id) throw new HttpError(404, 'phone_not_linked', 'Ce téléphone n’est pas encore lié à ce magasin')
  const once = await pool.query('UPDATE customer_phones SET last_window = $2 WHERE id = $1 AND last_window < $2', [phoneId, window])
  if (!once.rowCount) throw tooOld()

  const token = newCardToken()
  await pool.query('DELETE FROM phone_taps WHERE expires_at < now()') // ponytail: housekeeping at each tap; a scheduled job if it ever shows
  await pool.query(`INSERT INTO phone_taps (token_hash, customer_id, store_id, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 minute')`, [
    hashCardToken(token),
    phone.customer_id,
    till.storeId,
    TAP_MINUTES,
  ])
  return { token, usePoints, customerId: phone.customer_id }
}

// No 0/O, 1/I/L: read aloud at a counter, typed on a phone.
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const newLinkCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
/** "k7qm 2xpa" is what someone types. */
export const cleanLinkCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '')

export type Phone = { id: number; tokenHash: string; blocked: boolean }
const phoneBlocked = () => new HttpError(403, 'phone_blocked', 'Ce téléphone est bloqué par Kontwa : le client peut payer autrement')

export async function phoneOf(authorization: string | undefined): Promise<Phone | null> {
  const token = authorization?.replace(/^Bearer /, '')
  if (!token) return null
  const { rows } = await pool.query<Phone>(
    'SELECT id, token_hash AS "tokenHash", blocked_at IS NOT NULL AS blocked FROM customer_phones WHERE token_hash = $1',
    [hashToken(token)],
  )
  return rows[0] ?? null
}

/** The customer's side of the API: another token, which opens nothing of a till, and the reverse. */
export const requirePhone: RequestHandler = async (req, res, next) => {
  const phone = await phoneOf(req.headers.authorization)
  if (!phone) throw new HttpError(401, 'phone_unknown', 'Ce téléphone n’est plus lié : demandez un nouveau code au magasin')
  if (phone.blocked) throw phoneBlocked()
  res.locals.phone = phone
  next()
}
export const phoneIn = (locals: Record<string, unknown>): Phone => locals.phone as Phone

export const CUSTOMER_CHANNEL = 'kontwa_customer'
/** Tells the customer's phone once the transaction is written, or the phone they had until now. The same `tag` twice shows as one. */
export const tellCustomer = (db: pg.PoolClient | pg.Pool, message: { customerId: number; phoneId?: number; tag: string; text: string }) =>
  db.query('SELECT pg_notify($1, $2)', [CUSTOMER_CHANNEL, JSON.stringify(message)])
