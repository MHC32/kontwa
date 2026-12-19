import bcrypt from 'bcryptjs'
import { Router } from 'express'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  type Auth,
  assertPinNotLocked,
  authOf,
  countPinFailure,
  normalizePhone,
  outranks,
  pinSchema,
  type Role,
  requireRole,
  sessionOf,
} from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { pinHmac } from '../pin.js'
import { MY_STORES } from './stores.js'

export const employeesRouter = Router()

const id = z.coerce.number().int().positive()
// bcrypt ignores everything after 72 bytes: better refuse than pretend.
const password = z
  .string()
  .min(8)
  .refine((text) => Buffer.byteLength(text) <= 72, 'At most 72 bytes')
/** An empty box in the form means "none". */
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(120)
  .nullable()
  .transform((text) => text || null)
  .pipe(z.email().nullable())
const phone = z
  .string()
  .nullable()
  .transform((text) => (text?.trim() ? normalizePhone(text) : null))
  .pipe(
    z
      .string()
      .regex(/^\+\d{8,15}$/)
      .nullable(),
  )
const fields = z.object({
  fullName: z.string().trim().min(1).max(80),
  role: z.enum(['owner', 'manager', 'seller']),
  email,
  phone,
  commissionRate: z
    .number()
    .min(0)
    .max(100)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'At most 2 decimals'),
  // Left out: unchanged, or the open shop for a new person.
  storeIds: z
    .array(z.number().int().positive())
    .max(200)
    .transform((ids) => [...new Set(ids)])
    .optional(),
  password: password.nullable().default(null), // only read when the account gets its first back-office access
})
const createBody = fields.extend({ pin: pinSchema.nullable() })

const conflict = wordConflict({
  employees_store_pin_key: ['pin_taken', 'Ce PIN est déjà utilisé par un autre employé'],
  employees_email_key: ['email_taken', 'Cet e-mail est déjà utilisé par un autre compte'],
  employees_phone_key: ['phone_taken', 'Ce numéro est déjà utilisé par un autre compte'],
})
/** "Already taken" tells which PINs exist, perhaps the owner's: guessing is limited here as it is at the till. */
async function choosingPin<T>(me: Auth, save: () => Promise<T>): Promise<T> {
  const key = `set-pin:${me.employeeId}`
  await assertPinNotLocked(me.storeId, key)
  try {
    return await save()
  } catch (error) {
    if ((error as { constraint?: string }).constraint === 'employees_store_pin_key') await countPinFailure(me.storeId, key)
    return conflict(error)
  }
}
const forbidden = () => new HttpError(403, 'forbidden', 'Droits insuffisants')

type Target = { id: number; role: Role; status: 'active' | 'inactive'; password_hash: string | null }

/** The owner manages everyone, herself included; a manager only the sellers. */
const canManage = (me: Auth, target: Pick<Target, 'id' | 'role'>) =>
  target.id === me.employeeId ? me.role === 'owner' : outranks(me.role, target.role)

/** A manager may look up a colleague, not what she earns. */
const visibleRate = (me: Auth, e: Pick<Target, 'id' | 'role'> & { commissionRate: number }) =>
  canManage(me, e) || e.id === me.employeeId ? e.commissionRate : null

/**
 * Who this screen shows ($1 = business, $2 = open shop, $3 = role): the owner sees the whole business,
 * a manager the people of the open shop, owners included.
 */
const VISIBLE = `e.business_id = $1 AND ($3 = 'owner' OR e.role = 'owner'
  OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = $2))`
const STORE_IDS = `ARRAY(SELECT es.store_id FROM employee_stores es WHERE es.employee_id = e.id ORDER BY es.store_id) AS "storeIds"`

/**
 * Gives a person their shops. A manager only hands out the shops they work in themselves,
 * and leaves the person's other shops as they are.
 */
async function assignStores(db: PoolClient, me: Auth, employeeId: number, storeIds: number[]) {
  const { rows } = await db.query<{ id: number }>(`SELECT s.id FROM stores s WHERE ${MY_STORES}`, [me.businessId, me.employeeId, me.role])
  const mine = rows.map((s) => s.id)
  if (storeIds.some((id) => !mine.includes(id))) throw new HttpError(403, 'store_forbidden', 'Vous n’avez pas accès à ce magasin')
  await db.query('DELETE FROM employee_stores WHERE employee_id = $1 AND store_id = ANY($2::int[])', [employeeId, mine])
  await db.query('INSERT INTO employee_stores (employee_id, store_id) SELECT $1, unnest($2::int[])', [employeeId, storeIds])
  const { rowCount } = await db.query(
    `UPDATE employees e SET store_id = CASE WHEN EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = e.store_id)
                                            THEN e.store_id ELSE (SELECT min(store_id) FROM employee_stores WHERE employee_id = e.id) END
     WHERE e.id = $1 AND EXISTS (SELECT 1 FROM employee_stores WHERE employee_id = e.id)`,
    [employeeId],
  )
  if (!rowCount) throw new HttpError(422, 'store_required', 'Choisissez au moins un magasin')
}

/** FOR UPDATE: the role we check is still the role when we write. */
async function lockEmployee(db: PoolClient, me: Auth, employeeId: number): Promise<Target> {
  const { rows } = await db.query<Target>(`SELECT id, role, status, password_hash FROM employees e WHERE id = $4 AND ${VISIBLE} FOR UPDATE`, [
    me.businessId,
    me.storeId,
    me.role,
    employeeId,
  ])
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Employé introuvable')
  return rows[0]
}

/** The same rules as the database constraint, in words the form can show. */
function assertBackOfficeAccess(person: { role: Role; email: string | null; phone: string | null }, hasPassword: boolean) {
  if (person.role === 'seller') return
  if (!person.email && !person.phone) throw new HttpError(422, 'contact_required', 'Un gestionnaire se connecte avec un e-mail ou un téléphone')
  if (!hasPassword) throw new HttpError(422, 'password_required', 'Choisissez un mot de passe pour l’accès au back-office')
}

// The team, also used by the filters of other screens; contact details stay on the employee's own page.
employeesRouter.get('/employees', requireRole('manager'), async (_req, res) => {
  const me = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, full_name AS "fullName", role, status, pin_hmac IS NOT NULL AS "hasPin", commission_rate::float AS "commissionRate",
            ${STORE_IDS}
     FROM employees e WHERE ${VISIBLE} ORDER BY lower(full_name), id`,
    [me.businessId, me.storeId, me.role],
  )
  res.json({ employees: rows.map((e) => ({ ...e, commissionRate: visibleRate(me, e) })) })
})

employeesRouter.get('/employees/:id', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, full_name AS "fullName", role, status, email, phone, commission_rate::float AS "commissionRate",
            pin_hmac IS NOT NULL AS "hasPin", password_hash IS NOT NULL AS "hasPassword", ${STORE_IDS}
     FROM employees e WHERE id = $4 AND ${VISIBLE}`,
    [me.businessId, me.storeId, me.role, id.parse(req.params.id)],
  )
  const employee = rows[0]
  if (!employee) throw new HttpError(404, 'not_found', 'Employé introuvable')
  const editable = canManage(me, employee)
  res.json({ ...employee, commissionRate: visibleRate(me, employee), editable })
})

employeesRouter.post('/employees', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const person = createBody.parse(req.body)
  if (!outranks(me.role, person.role)) throw forbidden()
  assertBackOfficeAccess(person, person.password !== null)
  const passwordHash = person.role !== 'seller' && person.password ? await bcrypt.hash(person.password, 10) : null
  const employeeId = await choosingPin(me, () =>
    withTransaction(async (db) => {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO employees (business_id, store_id, full_name, role, email, phone, commission_rate, password_hash, pin_hmac)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          me.businessId,
          me.storeId,
          person.fullName,
          person.role,
          person.email,
          person.phone,
          person.commissionRate,
          passwordHash,
          person.pin && pinHmac(me.businessId, person.pin),
        ],
      )
      await assignStores(db, me, rows[0]!.id, person.storeIds ?? [me.storeId])
      return rows[0]!.id
    }),
  )
  res.status(201).json({ id: employeeId })
})

employeesRouter.put('/employees/:id', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const employeeId = id.parse(req.params.id)
  const person = fields.parse(req.body)
  const newHash = person.role !== 'seller' && person.password ? await bcrypt.hash(person.password, 10) : null
  await withTransaction(async (db) => {
    const target = await lockEmployee(db, me, employeeId)
    if (!canManage(me, target)) throw forbidden()
    if (target.id === me.employeeId) {
      if (person.role !== me.role) throw new HttpError(403, 'own_role', 'Vous ne pouvez pas changer votre propre rôle')
    } else if (!outranks(me.role, person.role)) throw forbidden()
    // Back to seller, the password goes away: it must not work again after a later promotion.
    const demoted = person.role === 'seller' && target.role !== 'seller'
    const passwordHash = demoted ? null : (target.role === 'seller' && newHash) || target.password_hash
    assertBackOfficeAccess(person, passwordHash !== null)
    await db.query('UPDATE employees SET full_name = $2, role = $3, email = $4, phone = $5, commission_rate = $6, password_hash = $7 WHERE id = $1', [
      employeeId,
      person.fullName,
      person.role,
      person.email,
      person.phone,
      person.commissionRate,
      passwordHash,
    ])
    if (person.storeIds) await assignStores(db, me, employeeId, person.storeIds)
    if (person.role === 'seller') await db.query('DELETE FROM sessions WHERE employee_id = $1', [employeeId])
  }).catch(conflict)
  res.json({ id: employeeId })
})

// A manager sets sellers' PINs, the owner sets everyone's, anyone above seller sets their own.
// ponytail: a till session already open keeps working up to 12 h after a PIN change; deactivating ends it at once.
employeesRouter.put('/employees/:id/pin', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const employeeId = id.parse(req.params.id)
  const { pin } = z.object({ pin: pinSchema }).parse(req.body)
  await choosingPin(me, () =>
    withTransaction(async (db) => {
      const target = await lockEmployee(db, me, employeeId)
      if (target.id !== me.employeeId && !canManage(me, target)) throw forbidden()
      if (target.status !== 'active') throw new HttpError(409, 'inactive', 'Réactivez ce compte avant de lui donner un PIN')
      // The UNIQUE (business_id, pin_hmac) constraint decides, even if two PINs are set at the same moment.
      await db.query('UPDATE employees SET pin_hmac = $1 WHERE id = $2', [pinHmac(me.businessId, pin), employeeId])
    }),
  )
  res.status(204).end()
})

const passwordBody = z.object({ password, currentPassword: z.string().optional() })

/** Your own password asks for the current one: a screen left open must not be enough to take the account over. */
employeesRouter.put('/employees/:id/password', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const employeeId = id.parse(req.params.id)
  const body = passwordBody.parse(req.body)
  const hash = await bcrypt.hash(body.password, 10)
  await withTransaction(async (db) => {
    const target = await lockEmployee(db, me, employeeId)
    const own = target.id === me.employeeId
    if (!own && !canManage(me, target)) throw forbidden()
    if (target.role === 'seller') throw new HttpError(409, 'pin_only', 'Un vendeur se connecte à la caisse avec son PIN')
    if (own && !(await bcrypt.compare(body.currentPassword ?? '', target.password_hash ?? ''))) {
      throw new HttpError(422, 'wrong_password', 'Le mot de passe actuel est incorrect')
    }
    await db.query('UPDATE employees SET password_hash = $1 WHERE id = $2', [hash, employeeId])
    // Every other browser is signed out; the one making its own change stays in.
    // ponytail: Bearer tokens (till, API clients) live until they expire; add a token version if that gets too long.
    await db.query('DELETE FROM sessions WHERE employee_id = $1 AND token_hash IS DISTINCT FROM $2', [employeeId, own ? sessionOf(req) : null])
  })
  res.status(204).end()
})

// Never deleted: old tickets carry the seller's name.
employeesRouter.put('/employees/:id/active', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const employeeId = id.parse(req.params.id)
  const { active } = z.object({ active: z.boolean() }).parse(req.body)
  await withTransaction(async (db) => {
    const target = await lockEmployee(db, me, employeeId)
    if (target.id === me.employeeId) throw new HttpError(403, 'own_account', 'Vous ne pouvez pas désactiver votre propre compte')
    if (!canManage(me, target)) throw forbidden()
    if (active) {
      await db.query(`UPDATE employees SET status = 'active' WHERE id = $1`, [employeeId])
    } else {
      await db.query(`UPDATE employees SET status = 'inactive', pin_hmac = NULL WHERE id = $1`, [employeeId])
      await db.query('DELETE FROM sessions WHERE employee_id = $1', [employeeId])
    }
  })
  res.status(204).end()
})
