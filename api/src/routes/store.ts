import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { pool } from '../db/pool.js'
import { MODIFIER_IDS } from '../modifiers.js'
import { ITEM_TAXES } from '../taxes.js'
import { MY_STORES } from './stores.js'

/** An item as a till knows it. It never sees the cost: a seller has no need to know the margin. */
export const TILL_PRODUCT = `p.id, p.name, p.category_id AS "categoryId", p.sku, p.barcode, p.sold_by AS "soldBy", coalesce(sp.price_cents, p.price_cents) AS "priceCents",
  sp.stock::float AS stock, p.track_stock AS "trackStock", sp.favorite, p.photo_id AS "photoId", p.description, p.color,
  p.family_id AS "familyId", f.name AS "familyName", p.option_values AS "optionValues", ${MODIFIER_IDS} AS "modifierIds", ${ITEM_TAXES} AS taxes
  FROM products p JOIN store_products sp ON sp.product_id = p.id LEFT JOIN product_families f ON f.id = p.family_id`

const productsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  familyId: z.coerce.number().int().positive().optional(), // every version of one item
  favorite: z.literal('true').optional(), // the first tab of the till
  limit: z.coerce.number().int().min(1).max(5000).default(50), // the whole shelf, kept by the till for when the connection is cut,
})

export const storeRouter = Router()

storeRouter.get('/me', async (_req, res) => {
  const { businessId, employeeId, storeId, role, rights } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT e.id, e.full_name AS "fullName", e.role, e.email, e.phone, e.address, e.status,
            e.commission_rate::float AS "commissionRate",
            json_build_object('id', s.id, 'name', s.name, 'address', s.address, 'phone', s.phone, 'logoId', s.logo_id) AS store,
            (SELECT json_build_object('id', b.id, 'name', b.name) FROM businesses b WHERE b.id = e.business_id) AS business
     FROM employees e JOIN stores s ON s.id = $2 WHERE e.id = $1`,
    [employeeId, storeId],
  )
  const { rows: stores } = await pool.query(`SELECT s.id, s.name, s.address, s.logo_id AS "logoId" FROM stores s WHERE ${MY_STORES} ORDER BY s.id`, [
    businessId,
    employeeId,
    role,
  ])
  res.json({ ...rows[0], rights, stores })
})

storeRouter.get('/products', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { search, categoryId, familyId, favorite, limit } = productsQuery.parse(req.query)
  // Escape LIKE wildcards so a search for "50%" matches the text, not everything.
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null
  // A scanned barcode or a typed SKU matches exactly; a name matches in part. Archived items are out of sale.
  const { rows } = await pool.query(
    `SELECT ${TILL_PRODUCT}
     WHERE sp.store_id = $1 AND sp.available AND p.archived_at IS NULL
       AND ($2::text IS NULL OR p.name ILIKE $2 OR lower(p.sku) = lower($3) OR p.barcode = $3)
       AND ($4::int IS NULL OR p.category_id = $4) AND ($6::int IS NULL OR p.family_id = $6) AND (NOT $7 OR sp.favorite)
     ORDER BY coalesce(f.name, p.name), p.family_id, p.id LIMIT $5`,
    [storeId, pattern, search ?? null, categoryId ?? null, limit, familyId ?? null, favorite === 'true'],
  )
  res.json({ products: rows })
})

// What the till shows as tabs above the items.
storeRouter.get('/categories', async (_req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, name, color,
            (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND p.archived_at IS NULL) AS "itemCount",
            EXISTS (SELECT 1 FROM products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $2
                    WHERE p.category_id = c.id AND p.archived_at IS NULL AND sp.available) AS "soldHere"
     FROM categories c WHERE business_id = $1 ORDER BY name`,
    [businessId, storeId],
  )
  res.json({ categories: rows })
})
