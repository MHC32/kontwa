import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { type RequestHandler, Router } from 'express'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { config } from './config.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'
import { pinHmac } from './pin.js'

export type Role = 'owner' | 'manager' | 'seller'
/** `storeId` is the shop open on the screen or the till; `businessId` is what its shops share. */
export type Auth = { employeeId: number; businessId: number; storeId: number; role: Role }
type TokenPayload = { employeeId: number; storeId?: number }

const RANK: Record<Role, number> = { seller: 1, manager: 2, owner: 3 }
const MAX_PIN_FAILURES = 5
const PIN_LOCK = '5 minutes'

const loginBody = z.object({
  identifier: z.string().trim().min(1), // email or phone
  password: z.string().min(1),
})
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN = 4 chiffres')
const pinBody = z.object({ storeId: z.number().int().positive(), pin: pinSchema })

const SESSION_COOKIE = '__Host-kontwa_session' // __Host-: the browser insists on Secure, Path=/ and no Domain
const SESSION_DAYS = 7
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const

/** "3700-0000", "509 3700 0000" and "+50937000000" are the same phone; eight digits alone are a Haitian number. */
export function normalizePhone(text: string): string {
  const digits = text.replace(/[\s().-]/g, '')
  return /^(509)?\d{8}$/.test(digits) ? `+509${digits.slice(-8)}` : digits.replace(/^00/, '+')
}

/** Reads one cookie from the raw header; the API needs no other cookie, so no parser dependency. */
function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=')
  }
  return undefined
}

/** The stored form of the back-office session making this request, if any. */
export const sessionOf = (req: Parameters<RequestHandler>[0]): string | null => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE)
  return token ? hashToken(token) : null
}

const sign = (payload: TokenPayload, expiresIn: '7d' | '12h') => jwt.sign(payload, config.jwtSecret, { expiresIn })

/** Whether employee `e` works in shop $1. The owner works in every shop of the business. */
const OPENS_STORE = `EXISTS (SELECT 1 FROM stores s WHERE s.id = $1 AND s.business_id = e.business_id
  AND (e.role = 'owner' OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = s.id)))`

export const authRouter = Router()

type Account = { id: number; fullName: string; role: Role }

/** Email or phone + password. Same error for an unknown account and a wrong password. */
async function checkPassword(body: unknown): Promise<Account> {
  const { identifier, password } = loginBody.parse(body)
  const { rows } = await pool.query<{ id: number; full_name: string; role: Role; password_hash: string | null; status: string }>(
    `SELECT id, full_name, role, password_hash, status FROM employees
     WHERE lower(email) = lower($1) OR phone = $2`,
    [identifier, normalizePhone(identifier)],
  )
  const employee = rows[0]
  // Same error for unknown user and wrong password, so the API does not reveal which accounts exist.
  if (!employee?.password_hash || !(await bcrypt.compare(password, employee.password_hash))) {
    throw new HttpError(401, 'invalid_credentials', 'Identifiant ou mot de passe incorrect')
  }
  if (employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  return { id: employee.id, fullName: employee.full_name, role: employee.role }
}

// API clients and tests: a Bearer token in the body.
authRouter.post('/login', async (req, res) => {
  const employee = await checkPassword(req.body)
  res.json({ token: sign({ employeeId: employee.id }, '7d'), employee })
})

// Back-office: the session lives in an httpOnly cookie that page scripts cannot read, and in the database,
// so logging out or deactivating an employee ends it at once.
authRouter.post('/session', async (req, res) => {
  const employee = await checkPassword(req.body)
  if (employee.role === 'seller')
    throw new HttpError(403, 'back_office_forbidden', 'Le back-office est réservé aux responsables : utilisez la caisse')
  const token = randomBytes(32).toString('base64url')
  await pool.query('DELETE FROM sessions WHERE expires_at < now()') // ponytail: housekeeping at login; a scheduled job if logins get rare
  await pool.query(`INSERT INTO sessions (token_hash, employee_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')`, [
    hashToken(token),
    employee.id,
    SESSION_DAYS,
  ])
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400_000 })
  res.json({ employee })
})

authRouter.delete('/session', async (req, res) => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE)
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
  res.clearCookie(SESSION_COOKIE, cookieOptions)
  res.status(204).end()
})

export async function assertPinNotLocked(storeId: number, clientKey: string): Promise<void> {
  const locked = await pool.query('SELECT 1 FROM pin_attempts WHERE store_id = $1 AND client_key = $2 AND locked_until > now()', [storeId, clientKey])
  if (locked.rowCount) throw new HttpError(429, 'too_many_attempts', 'Trop d’essais, réessayez dans 5 minutes')
}

/** One atomic statement, so two wrong PINs typed at the same time both count. */
export async function countPinFailure(storeId: number, clientKey: string): Promise<void> {
  await pool.query(
    `INSERT INTO pin_attempts (store_id, client_key, failures) VALUES ($1, $2, 1)
     ON CONFLICT (store_id, client_key) DO UPDATE SET
       failures     = CASE WHEN pin_attempts.failures + 1 >= $3 THEN 0 ELSE pin_attempts.failures + 1 END,
       locked_until = CASE WHEN pin_attempts.failures + 1 >= $3 THEN now() + $4::interval ELSE pin_attempts.locked_until END`,
    [storeId, clientKey, MAX_PIN_FAILURES, PIN_LOCK],
  )
}

// Till: store + 4-digit PIN, one shift-long session.
authRouter.post('/pin', async (req, res) => {
  const { storeId, pin } = pinBody.parse(req.body)
  const clientKey = req.ip ?? 'unknown' // ponytail: per IP; switch to a registered device id when devices exist

  await assertPinNotLocked(storeId, clientKey)

  // An unknown shop has no business: the hash matches nobody, and the try is counted like any other.
  const { rows: stores } = await pool.query<{ business_id: number }>('SELECT business_id FROM stores WHERE id = $1', [storeId])
  const businessId = stores[0]?.business_id ?? 0
  const { rows } = await pool.query<{ id: number; full_name: string; role: Role }>(
    `SELECT id, full_name, role FROM employees e WHERE business_id = $2 AND pin_hmac = $3 AND ${OPENS_STORE}`,
    [storeId, businessId, pinHmac(businessId, pin)],
  )
  const employee = rows[0]
  if (!employee) {
    await countPinFailure(storeId, clientKey)
    throw new HttpError(401, 'invalid_pin', 'PIN incorrect')
  }
  // No status check: the database refuses a PIN on a deactivated account (0014).
  await pool.query('DELETE FROM pin_attempts WHERE store_id = $1 AND client_key = $2', [storeId, clientKey])
  res.json({
    token: sign({ employeeId: employee.id, storeId }, '12h'),
    employee: { id: employee.id, fullName: employee.full_name, role: employee.role },
  })
})

/** Who is calling: the till's Bearer token, or the back-office session cookie. */
async function callerOf(req: Parameters<RequestHandler>[0]): Promise<TokenPayload> {
  const bearer = req.headers.authorization?.replace(/^Bearer /, '')
  if (bearer) {
    try {
      return jwt.verify(bearer, config.jwtSecret) as TokenPayload
    } catch {
      throw new HttpError(401, 'unauthenticated', 'Session expirée, reconnectez-vous')
    }
  }
  const token = readCookie(req.headers.cookie, SESSION_COOKIE)
  if (!token) throw new HttpError(401, 'unauthenticated', 'Connexion requise')
  const { rows } = await pool.query<{ employee_id: number }>('SELECT employee_id FROM sessions WHERE token_hash = $1 AND expires_at > now()', [
    hashToken(token),
  ])
  if (!rows[0]) throw new HttpError(401, 'unauthenticated', 'Session expirée, reconnectez-vous')
  // A browser sends the cookie whatever site starts the request: a change must come from the back-office itself.
  // SameSite=Strict already blocks this; the Origin check is the second lock (CSRF).
  if (!SAFE_METHODS.has(req.method) && !config.allowedOrigins.includes(req.headers.origin ?? '')) {
    throw new HttpError(403, 'origin_forbidden', 'Requête refusée : origine non autorisée')
  }
  return { employeeId: rows[0].employee_id }
}

const storeHeader = z.coerce.number().int().positive().max(2_147_483_647)

/**
 * Identifies the caller, then reads role, status and shops from the database: a change takes effect at the next request.
 * A till stays in the shop where the PIN was typed; the back-office names the open shop in X-Store-Id.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const caller = await callerOf(req)
  const named = req.headers['x-store-id']
  const asked = caller.storeId ?? (named === undefined ? null : storeHeader.parse(named))
  const { rows } = await pool.query<{ business_id: number; store_id: number; role: Role; status: string; opens: boolean }>(
    `SELECT e.business_id, e.store_id, e.role, e.status, ($1::int IS NULL OR ${OPENS_STORE}) AS opens FROM employees e WHERE e.id = $2`,
    [asked, caller.employeeId],
  )
  const employee = rows[0]
  if (employee?.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  if (!employee.opens) throw new HttpError(403, 'store_forbidden', 'Vous n’avez pas accès à ce magasin')
  res.locals.auth = {
    employeeId: caller.employeeId,
    businessId: employee.business_id,
    storeId: asked ?? employee.store_id,
    role: employee.role,
  } satisfies Auth
  next()
}

/** Lets through `minimum` and every role above it (owner > manager > seller). */
export const requireRole =
  (minimum: Role): RequestHandler =>
  (_req, res, next) => {
    if (RANK[authOf(res.locals).role] < RANK[minimum]) throw new HttpError(403, 'forbidden', 'Droits insuffisants')
    next()
  }

export const outranks = (a: Role, b: Role) => RANK[a] > RANK[b]

export const authOf = (locals: Record<string, unknown>): Auth => locals.auth as Auth
