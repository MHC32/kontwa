import bcrypt from 'bcryptjs'
import { Router, type RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { config } from './config.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'
import { pinHmac } from './pin.js'

export type Role = 'owner' | 'manager' | 'seller'
export type Auth = { employeeId: number; storeId: number; role: Role }
type TokenPayload = { employeeId: number }

const RANK: Record<Role, number> = { seller: 1, manager: 2, owner: 3 }
const MAX_PIN_FAILURES = 5
const PIN_LOCK = '5 minutes'

const loginBody = z.object({
  identifier: z.string().trim().min(1), // email or phone
  password: z.string().min(1),
})
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN = 4 chiffres')
const pinBody = z.object({ storeId: z.number().int().positive(), pin: pinSchema })

const sign = (employeeId: number, expiresIn: '7d' | '12h') =>
  jwt.sign({ employeeId } satisfies TokenPayload, config.jwtSecret, { expiresIn })

export const authRouter = Router()

// Back-office: email or phone + password, long session.
authRouter.post('/login', async (req, res) => {
  const { identifier, password } = loginBody.parse(req.body)
  const { rows } = await pool.query<{ id: number; full_name: string; role: Role; password_hash: string; status: string }>(
    `SELECT id, full_name, role, password_hash, status FROM employees
     WHERE lower(email) = lower($1) OR phone = $1`,
    [identifier],
  )
  const employee = rows[0]
  // Same error for unknown user and wrong password, so the API does not reveal which accounts exist.
  if (!employee || !(await bcrypt.compare(password, employee.password_hash))) {
    throw new HttpError(401, 'invalid_credentials', 'Identifiant ou mot de passe incorrect')
  }
  if (employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  res.json({ token: sign(employee.id, '7d'), employee: { id: employee.id, fullName: employee.full_name, role: employee.role } })
})

// Till: store + 4-digit PIN, one shift-long session.
authRouter.post('/pin', async (req, res) => {
  const { storeId, pin } = pinBody.parse(req.body)
  const clientKey = req.ip ?? 'unknown' // ponytail: per IP; switch to a registered device id when devices exist

  const locked = await pool.query(
    'SELECT 1 FROM pin_attempts WHERE store_id = $1 AND client_key = $2 AND locked_until > now()',
    [storeId, clientKey],
  )
  if (locked.rowCount) throw new HttpError(429, 'too_many_attempts', 'Trop d’essais, réessayez dans 5 minutes')

  const { rows } = await pool.query<{ id: number; full_name: string; role: Role; status: string }>(
    'SELECT id, full_name, role, status FROM employees WHERE store_id = $1 AND pin_hmac = $2',
    [storeId, pinHmac(storeId, pin)],
  )
  const employee = rows[0]
  if (!employee) {
    // One atomic statement, so two wrong PINs typed at the same time both count.
    await pool.query(
      `INSERT INTO pin_attempts (store_id, client_key, failures) VALUES ($1, $2, 1)
       ON CONFLICT (store_id, client_key) DO UPDATE SET
         failures     = CASE WHEN pin_attempts.failures + 1 >= $3 THEN 0 ELSE pin_attempts.failures + 1 END,
         locked_until = CASE WHEN pin_attempts.failures + 1 >= $3 THEN now() + $4::interval ELSE pin_attempts.locked_until END`,
      [storeId, clientKey, MAX_PIN_FAILURES, PIN_LOCK],
    )
    throw new HttpError(401, 'invalid_pin', 'PIN incorrect')
  }
  if (employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')

  await pool.query('DELETE FROM pin_attempts WHERE store_id = $1 AND client_key = $2', [storeId, clientKey])
  res.json({ token: sign(employee.id, '12h'), employee: { id: employee.id, fullName: employee.full_name, role: employee.role } })
})

/** Checks the token, then reads role and status from the database: a change takes effect at the next request. */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '')
  if (!token) throw new HttpError(401, 'unauthenticated', 'Connexion requise')
  let employeeId: number
  try {
    employeeId = (jwt.verify(token, config.jwtSecret) as TokenPayload).employeeId
  } catch {
    throw new HttpError(401, 'unauthenticated', 'Session expirée, reconnectez-vous')
  }
  const { rows } = await pool.query<{ store_id: number; role: Role; status: string }>(
    'SELECT store_id, role, status FROM employees WHERE id = $1',
    [employeeId],
  )
  const employee = rows[0]
  if (!employee || employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  res.locals.auth = { employeeId, storeId: employee.store_id, role: employee.role } satisfies Auth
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
