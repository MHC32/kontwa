import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { pool } from '../db/pool.js'

const productsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

const receiptBody = z.object({ footer: z.string().trim().max(200) })

export const storeRouter = Router()

storeRouter.get('/me', async (_req, res) => {
  const { employeeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT e.id, e.full_name AS "fullName", e.email, e.phone, e.address, e.status,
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
    `SELECT id, name, price_cents AS "priceCents", stock FROM products
     WHERE store_id = $1 AND ($2::text IS NULL OR name ILIKE $2)
     ORDER BY name LIMIT $3`,
    [storeId, pattern, limit],
  )
  res.json({ products: rows })
})

storeRouter.get('/settings/receipt', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query('SELECT receipt_footer AS footer FROM stores WHERE id = $1', [storeId])
  res.json(rows[0])
})

storeRouter.put('/settings/receipt', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { footer } = receiptBody.parse(req.body)
  await pool.query('UPDATE stores SET receipt_footer = $1 WHERE id = $2', [footer, storeId])
  res.json({ footer })
})
