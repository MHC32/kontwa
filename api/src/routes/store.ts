import { Router } from 'express'
import { z } from 'zod'
import { authOf, outranks, pinSchema, requireRole, type Role } from '../auth.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { pinHmac } from '../pin.js'

const productsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

const receiptBody = z.object({ footer: z.string().trim().max(200) })

export const storeRouter = Router()

storeRouter.get('/me', async (_req, res) => {
  const { employeeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT e.id, e.full_name AS "fullName", e.role, e.email, e.phone, e.address, e.status,
            e.commission_rate::float AS "commissionRate",
            json_build_object('id', s.id, 'name', s.name, 'address', s.address) AS store
     FROM employees e JOIN stores s ON s.id = e.store_id WHERE e.id = $1`,
    [employeeId],
  )
  res.json(rows[0])
})

storeRouter.get('/products', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { search, limit } = productsQuery.parse(req.query)
  // Escape LIKE wildcards so a search for "50%" matches the text, not everything.
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null
  const { rows } = await pool.query(
    `SELECT id, name, price_cents AS "priceCents", stock, track_stock AS "trackStock" FROM products
     WHERE store_id = $1 AND ($2::text IS NULL OR name ILIKE $2)
     ORDER BY name LIMIT $3`,
    [storeId, pattern, limit],
  )
  res.json({ products: rows })
})

// What the till shows as payment buttons.
storeRouter.get('/payment-methods', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, name, kind, rounding_step_cents AS "roundingStepCents", rounding_rule AS "roundingRule"
     FROM payment_methods WHERE store_id = $1 AND active ORDER BY id`,
    [storeId],
  )
  res.json({ paymentMethods: rows })
})

storeRouter.get('/settings/receipt', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query('SELECT receipt_footer AS footer FROM stores WHERE id = $1', [storeId])
  res.json(rows[0])
})

storeRouter.put('/settings/receipt', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { footer } = receiptBody.parse(req.body)
  await pool.query('UPDATE stores SET receipt_footer = $1 WHERE id = $2', [footer, storeId])
  res.json({ footer })
})

const employeeParams = z.object({ id: z.coerce.number().int().positive() })

// A manager sets sellers' PINs, the owner sets everyone's, anyone above seller sets their own.
storeRouter.put('/employees/:id/pin', requireRole('manager'), async (req, res) => {
  const me = authOf(res.locals)
  const { id } = employeeParams.parse(req.params)
  const { pin } = z.object({ pin: pinSchema }).parse(req.body)
  const { rows } = await pool.query<{ role: Role }>('SELECT role FROM employees WHERE id = $1 AND store_id = $2', [id, me.storeId])
  const target = rows[0]
  if (!target) throw new HttpError(404, 'not_found', 'Employé introuvable')
  if (id !== me.employeeId && !outranks(me.role, target.role)) throw new HttpError(403, 'forbidden', 'Droits insuffisants')
  try {
    await pool.query('UPDATE employees SET pin_hmac = $1 WHERE id = $2', [pinHmac(me.storeId, pin), id])
  } catch (error) {
    // The UNIQUE (store_id, pin_hmac) constraint decides, even if two PINs are set at the same moment.
    if ((error as { constraint?: string }).constraint === 'employees_store_pin_key') {
      throw new HttpError(409, 'pin_taken', 'Ce PIN est déjà utilisé dans ce magasin')
    }
    throw error
  }
  res.status(204).end()
})
