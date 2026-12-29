import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { Router } from 'express'
import { z } from 'zod'
import { assertNotLocked, countAttempt } from '../attempts.js'
import { emailSchema, hashToken, normalizePhone, openSession, passwordSchema } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { assertCanMail, sendMail } from '../mail.js'

// What a person does before having a session: open a shop, or find the way back into it.
export const accountsRouter = Router()

const signupBody = z.object({
  storeName: z.string().trim().min(1).max(40),
  fullName: z.string().trim().min(1).max(80),
  email: emailSchema,
  password: passwordSchema,
})
const conflict = wordConflict({ employees_email_key: ['email_taken', 'Cet e-mail a déjà un compte : connectez-vous'] })

// ponytail: the address is not verified; send a confirmation link once a mail service is chosen.
accountsRouter.post('/signup', async (req, res) => {
  const body = signupBody.parse(req.body)
  const key = `signup:${req.ip}`
  await assertNotLocked(key)
  await countAttempt(key) // every one counts: nobody opens five shops in a row
  const passwordHash = await bcrypt.hash(body.password, 10)
  const employee = await withTransaction(async (db) => {
    const { rows: shop } = await db.query<{ businessId: number; storeId: number }>(
      `WITH b AS (INSERT INTO businesses (name) VALUES ($1) RETURNING id)
       INSERT INTO stores (business_id, name) SELECT id, $1 FROM b RETURNING business_id AS "businessId", id AS "storeId"`,
      [body.storeName],
    )
    const { businessId, storeId } = shop[0]!
    const { rows } = await db.query<{ id: number }>(
      `WITH e AS (
         INSERT INTO employees (business_id, store_id, full_name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5, 'owner') RETURNING id, store_id
       ) INSERT INTO employee_stores (employee_id, store_id) SELECT id, store_id FROM e RETURNING employee_id AS id`,
      [businessId, storeId, body.fullName, body.email, passwordHash],
    )
    // Coins under 5 HTG are rare: cash is rounded from the first day, and the owner may change it.
    await db.query(
      `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents)
       VALUES ($1, 'Espèces', 'cash', 500), ($1, 'Carte', 'card', NULL), ($1, 'Carte du magasin', 'store_card', NULL)`,
      [storeId],
    )
    // The MonCash button shows at the till once the owner connects their account (Réglages).
    await db.query(`INSERT INTO payment_methods (store_id, name, kind) VALUES ($1, 'MonCash', 'mobile')`, [storeId])
    return { id: rows[0]!.id, fullName: body.fullName, role: 'owner' as const }
  }).catch(conflict)
  await openSession(res, employee.id)
  res.status(201).json({ employee })
})

accountsRouter.post('/password/forgot', async (req, res) => {
  const { identifier } = z.object({ identifier: z.string().trim().min(1).max(120) }).parse(req.body)
  assertCanMail() // before looking for the account: the refusal must not say whether it exists
  const key = `forgot:${req.ip}`
  await assertNotLocked(key)
  await countAttempt(key)
  const { rows } = await pool.query<{ id: number; email: string }>(
    `SELECT id, email FROM employees
     WHERE (lower(email) = lower($1) OR phone = $2) AND email IS NOT NULL AND password_hash IS NOT NULL AND status = 'active'`,
    [identifier, normalizePhone(identifier)],
  )
  const employee = rows[0]
  if (employee) {
    const token = randomBytes(32).toString('base64url')
    await pool.query('DELETE FROM password_resets WHERE expires_at < now() OR employee_id = $1', [employee.id]) // only the last link works
    await pool.query(`INSERT INTO password_resets (token_hash, employee_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [
      hashToken(token),
      employee.id,
    ])
    sendMail({
      to: employee.email,
      subject: 'Votre nouveau mot de passe Kontwa',
      // After the #: a browser never sends that part to a server, so the link stays out of every log.
      text: `Choisissez un nouveau mot de passe, dans l’heure :\n${config.allowedOrigins[0]}/nouveau-mot-de-passe#${token}\n\nSi vous n’avez rien demandé, ignorez ce message.`,
    })
  }
  res.status(204).end() // the same answer for an unknown account
})

accountsRouter.post('/password/reset', async (req, res) => {
  const { token, password } = z.object({ token: z.string().min(1).max(100), password: passwordSchema }).parse(req.body)
  const passwordHash = await bcrypt.hash(password, 10)
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ employee_id: number }>(
      'DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING employee_id',
      [hashToken(token)],
    )
    const employeeId = rows[0]?.employee_id
    if (employeeId === undefined) throw new HttpError(410, 'link_expired', 'Ce lien a expiré ou a déjà servi : demandez-en un autre')
    // Someone turned into a seller since then has no password any more, and must not get one back.
    const { rowCount } = await db.query(`UPDATE employees SET password_hash = $2 WHERE id = $1 AND password_hash IS NOT NULL AND status = 'active'`, [
      employeeId,
      passwordHash,
    ])
    if (!rowCount) throw new HttpError(403, 'inactive', 'Ce compte n’a plus accès au back-office')
    await db.query('DELETE FROM sessions WHERE employee_id = $1', [employeeId])
  })
  res.status(204).end()
})
