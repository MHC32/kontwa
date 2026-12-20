import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { type RequestHandler, type Response, Router } from 'express'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { assertNotLocked, countAttempt, forgetAttempts } from './attempts.js'
import { config } from './config.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'
import { pinHmac } from './pin.js'
import { RIGHTS, type Right, rightsOf, type TillRight } from './rights.js'

export type Role = 'owner' | 'manager' | 'seller'
/** `storeId` is the shop open on the screen or the till; `businessId` is what its shops share. */
export type Auth = {
  employeeId: number
  businessId: number
  storeId: number
  role: Role
  rights: readonly Right[]
  deviceId: number | null // the till, when the PIN was typed on one
}
type TokenPayload = { employeeId: number; storeId?: number; deviceId?: number }

const RANK: Record<Role, number> = { seller: 1, manager: 2, owner: 3 }

const loginBody = z.object({
  identifier: z.string().trim().min(1), // email or phone
  password: z.string().min(1),
})
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN = 4 chiffres')
const pinBody = z.object({ device: z.string().min(1).max(100), pin: pinSchema })
// bcrypt ignores everything after 72 bytes: better refuse than pretend.
export const passwordSchema = z
  .string()
  .min(8)
  .refine((text) => Buffer.byteLength(text) <= 72, 'At most 72 bytes')
export const emailSchema = z.string().trim().toLowerCase().max(120).pipe(z.email())

const SESSION_COOKIE = '__Host-kontwa_session' // __Host-: the browser insists on Secure, Path=/ and no Domain
const SESSION_DAYS = 7
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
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

// Compared when the account does not exist, so the answer takes as long and gives nothing away.
const NOBODY = bcrypt.hashSync(randomBytes(16).toString('hex'), 10)

/** Email or phone + password. Same error for an unknown account and a wrong password. */
async function checkPassword(req: Parameters<RequestHandler>[0]): Promise<Account> {
  const { identifier, password } = loginBody.parse(req.body)
  const key = `password:${req.ip}:${hashToken(identifier.toLowerCase())}` // from here, on this account: nobody can lock someone else out
  await assertNotLocked(key)
  const { rows } = await pool.query<{ id: number; full_name: string; role: Role; password_hash: string | null; status: string }>(
    `SELECT id, full_name, role, password_hash, status FROM employees
     WHERE lower(email) = lower($1) OR phone = $2`,
    [identifier, normalizePhone(identifier)],
  )
  const employee = rows[0]
  // Same error for unknown user and wrong password, so the API does not reveal which accounts exist.
  const right = await bcrypt.compare(password, employee?.password_hash ?? NOBODY)
  if (!employee?.password_hash || !right) {
    await countAttempt(key)
    throw new HttpError(401, 'invalid_credentials', 'Identifiant ou mot de passe incorrect')
  }
  await forgetAttempts(key)
  if (employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  return { id: employee.id, fullName: employee.full_name, role: employee.role }
}

// API clients and tests: a Bearer token in the body.
authRouter.post('/login', async (req, res) => {
  const employee = await checkPassword(req)
  res.json({ token: sign({ employeeId: employee.id }, '7d'), employee })
})

/** Signs someone in to the back-office. Their rights have been checked by the caller. */
export async function openSession(res: Response, employeeId: number): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  await pool.query('DELETE FROM sessions WHERE expires_at < now()') // ponytail: housekeeping at login; a scheduled job if logins get rare
  await pool.query(`INSERT INTO sessions (token_hash, employee_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')`, [
    hashToken(token),
    employeeId,
    SESSION_DAYS,
  ])
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400_000 })
}

// Back-office: the session lives in an httpOnly cookie that page scripts cannot read, and in the database,
// so logging out or deactivating an employee ends it at once.
authRouter.post('/session', async (req, res) => {
  const employee = await checkPassword(req)
  if (employee.role === 'seller')
    throw new HttpError(403, 'back_office_forbidden', 'Le back-office est réservé aux responsables : utilisez la caisse')
  await openSession(res, employee.id)
  res.json({ employee })
})

authRouter.delete('/session', async (req, res) => {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE)
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
  res.clearCookie(SESSION_COOKIE, cookieOptions)
  res.status(204).end()
})

// Till: an installed device + 4-digit PIN, one shift-long session. The device says which shop it is.
authRouter.post('/pin', async (req, res) => {
  const { device: token, pin } = pinBody.parse(req.body)
  const { rows: devices } = await pool.query<{ id: number; store_id: number; business_id: number; blocked: boolean }>(
    'SELECT d.id, d.store_id, s.business_id, d.blocked_at IS NOT NULL AS blocked FROM devices d JOIN stores s ON s.id = d.store_id WHERE token_hash = $1',
    [hashToken(token)],
  )
  const device = devices[0]
  if (!device) throw new HttpError(403, 'device_unknown', 'Cette caisse n’est pas installée : un responsable doit se connecter')
  if (device.blocked) throw new HttpError(403, 'device_blocked', 'Cette caisse est bloquée : voyez un responsable')
  const employee = await readPin({ deviceId: device.id, storeId: device.store_id, businessId: device.business_id }, pin)
  if (!employee) throw new HttpError(401, 'invalid_pin', 'PIN incorrect')
  await pool.query('UPDATE devices SET last_seen_at = now() WHERE id = $1', [device.id])
  res.json({
    token: sign({ employeeId: employee.id, storeId: device.store_id, deviceId: device.id }, '12h'),
    employee,
  })
})

const ALL_TRIES = 20 // in an hour, right PINs in between or not

/**
 * Whose PIN this is. Every wrong one counts for the till it was typed on, whichever screen asked for it.
 * A right PIN clears the short count but not the long one: a seller could otherwise look for the manager's PIN
 * four tries at a time, with their own in between.
 */
async function readPin(till: { deviceId: number; storeId: number; businessId: number }, pin: string) {
  const key = `pin:${till.deviceId}`
  const all = `${key}:all`
  await assertNotLocked(key, all)
  // No status check: the database refuses a PIN on a deactivated account (0014).
  const { rows } = await pool.query<{ id: number; fullName: string; role: Role; rights: Right[] | null }>(
    `SELECT e.id, e.full_name AS "fullName", e.role, ${RIGHTS} AS rights FROM employees e JOIN businesses b ON b.id = e.business_id
     WHERE e.business_id = $2 AND e.pin_hmac = $3 AND ${OPENS_STORE}`,
    [till.storeId, till.businessId, pinHmac(till.businessId, pin)],
  )
  const employee = rows[0]
  if (!employee) {
    await Promise.all([countAttempt(key), countAttempt(all, ALL_TRIES)])
    return null
  }
  await forgetAttempts(key)
  return { ...employee, rights: rightsOf(employee.role, employee.rights) }
}

/**
 * Who answers for an action at the till: null when the caller has the right, or the person who typed their PIN to allow it.
 * The PIN comes with the action itself and is checked each time: nothing is left open behind it.
 */
export async function approverFor(me: Auth, right: TillRight, pin: string | undefined): Promise<{ id: number; fullName: string } | null> {
  if (me.rights.includes(right)) return null
  if (me.deviceId === null) throw new HttpError(403, 'forbidden', 'Droits insuffisants')
  if (pin === undefined) throw new HttpError(403, 'approval_required', 'Un responsable doit autoriser avec son PIN')
  const approver = await readPin({ ...me, deviceId: me.deviceId }, pin)
  if (!approver) throw new HttpError(422, 'invalid_pin', 'PIN incorrect')
  if (!approver.rights.includes(right)) throw new HttpError(403, 'approver_forbidden', `${approver.fullName} ne peut pas autoriser cela`)
  return approver
}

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
  const { rows } = await pool.query<{
    business_id: number
    store_id: number
    role: Role
    rights: Right[] | null
    status: string
    opens: boolean
    blocked: boolean
  }>(
    `SELECT e.business_id, e.store_id, e.role, e.status, ${RIGHTS} AS rights, ($1::int IS NULL OR ${OPENS_STORE}) AS opens,
            EXISTS (SELECT 1 FROM devices WHERE id = $3 AND blocked_at IS NOT NULL) AS blocked
     FROM employees e JOIN businesses b ON b.id = e.business_id WHERE e.id = $2`,
    [asked, caller.employeeId, caller.deviceId ?? null],
  )
  const employee = rows[0]
  if (employee?.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  if (employee.blocked) throw new HttpError(401, 'device_blocked', 'Cette caisse est bloquée : voyez un responsable')
  if (!employee.opens) throw new HttpError(403, 'store_forbidden', 'Vous n’avez pas accès à ce magasin')
  res.locals.auth = {
    employeeId: caller.employeeId,
    businessId: employee.business_id,
    storeId: asked ?? employee.store_id,
    role: employee.role,
    rights: rightsOf(employee.role, employee.rights),
    deviceId: caller.deviceId ?? null,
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

/** Lets through whoever was given this right by the owner. */
export const requireRight =
  (right: Right): RequestHandler =>
  (_req, res, next) => {
    if (!authOf(res.locals).rights.includes(right)) throw new HttpError(403, 'forbidden', 'Droits insuffisants')
    next()
  }

export const outranks = (a: Role, b: Role) => RANK[a] > RANK[b]

export const authOf = (locals: Record<string, unknown>): Auth => locals.auth as Auth
