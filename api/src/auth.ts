import bcrypt from 'bcryptjs'
import { Router, type RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { config } from './config.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'

export type Auth = { employeeId: number; storeId: number }

const loginBody = z.object({
  identifier: z.string().trim().min(1), // email or phone
  password: z.string().min(1),
})

export const authRouter = Router()

authRouter.post('/login', async (req, res) => {
  const { identifier, password } = loginBody.parse(req.body)
  const { rows } = await pool.query<{ id: number; store_id: number; full_name: string; password_hash: string; status: string }>(
    `SELECT id, store_id, full_name, password_hash, status FROM employees
     WHERE lower(email) = lower($1) OR phone = $1`,
    [identifier],
  )
  const employee = rows[0]
  // Same error for unknown user and wrong password, so the API does not reveal which accounts exist.
  if (!employee || !(await bcrypt.compare(password, employee.password_hash))) {
    throw new HttpError(401, 'invalid_credentials', 'Identifiant ou mot de passe incorrect')
  }
  if (employee.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')

  const payload: Auth = { employeeId: employee.id, storeId: employee.store_id }
  const token = jwt.sign(payload, config.jwtSecret, { expiresIn: '7d' })
  res.json({ token, employee: { id: employee.id, fullName: employee.full_name } })
})

export const requireAuth: RequestHandler = (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '')
  if (!token) throw new HttpError(401, 'unauthenticated', 'Connexion requise')
  try {
    const { employeeId, storeId } = jwt.verify(token, config.jwtSecret) as Auth
    res.locals.auth = { employeeId, storeId } satisfies Auth
  } catch {
    throw new HttpError(401, 'unauthenticated', 'Session expirée, reconnectez-vous')
  }
  next()
}

export const authOf = (locals: Record<string, unknown>): Auth => locals.auth as Auth
