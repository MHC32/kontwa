import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { pool } from '../db/pool.js'

const productsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export const storeRouter = Router()

storeRouter.get('/me', async (_req, res) => {
  const { employeeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT e.id, e.full_name AS "fullName", e.role, e.email, e.phone, e.address, e.status,
            e.commission_rate::float AS "commissionRate",
            json_build_object('id', s.id, 'name', s.name, 'address', s.address, 'logoId', s.logo_id) AS store
     FROM employees e JOIN stores s ON s.id = e.store_id WHERE e.id = $1`,
    [employeeId],
  )
  res.json(rows[0])
})

storeRouter.get('/products', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { search, categoryId, limit } = productsQuery.parse(req.query)
  // Escape LIKE wildcards so a search for "50%" matches the text, not everything.
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null
  // The till never sees the cost: a seller has no need to know the margin.
  // A scanned barcode or a typed SKU matches exactly; a name matches in part. Archived items are out of sale.
  const { rows } = await pool.query(
    `SELECT id, name, category_id AS "categoryId", sku, barcode, sold_by AS "soldBy", price_cents AS "priceCents",
            stock::float AS stock, track_stock AS "trackStock", photo_id AS "photoId"
     FROM products
     WHERE store_id = $1 AND archived_at IS NULL
       AND ($2::text IS NULL OR name ILIKE $2 OR lower(sku) = lower($3) OR barcode = $3)
       AND ($4::int IS NULL OR category_id = $4)
     ORDER BY name LIMIT $5`,
    [storeId, pattern, search ?? null, categoryId ?? null, limit],
  )
  res.json({ products: rows })
})

// What the till shows as tabs above the items.
storeRouter.get('/categories', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, name, color,
            (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND p.archived_at IS NULL) AS "itemCount"
     FROM categories c WHERE store_id = $1 ORDER BY name`,
    [storeId],
  )
  res.json({ categories: rows })
})
