import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { TIMEZONE } from '../period.js'
import { LOW_STOCK } from './catalog.js'

export const storesRouter = Router()

/** The shops this person may open: all of them for the owner. $1 = business, $2 = employee, $3 = role. */
export const MY_STORES = `s.business_id = $1 AND ($3 = 'owner' OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.store_id = s.id AND es.employee_id = $2))`

// One line per shop, with what the owner asks first: how is it going today, and what is missing on the shelves.
storesRouter.get('/stores', requireRole('manager'), async (_req, res) => {
  const { businessId, employeeId, role } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.address, s.logo_id AS "logoId",
            (SELECT count(*)::int FROM employees e WHERE e.status = 'active' AND e.business_id = s.business_id
               AND (e.role = 'owner' OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = s.id))) AS "employeeCount",
            (SELECT count(*)::int FROM store_products sp JOIN products p ON p.id = sp.product_id WHERE sp.store_id = s.id AND ${LOW_STOCK}) AS "lowCount",
            today.count AS "saleCount", today.net AS "netCents"
     FROM stores s, LATERAL (
       SELECT (count(*) FILTER (WHERE t.kind = 'sale'))::int AS count,
              coalesce(sum(CASE WHEN t.kind = 'sale' THEN 1 ELSE -1 END * (t.total_cents - t.added_tax_cents)), 0)::float AS net
       FROM tickets t WHERE t.store_id = s.id AND t.status = 'completed' AND t.created_at >= (now() AT TIME ZONE $4)::date::timestamp AT TIME ZONE $4
     ) today
     WHERE ${MY_STORES} ORDER BY s.id`,
    [businessId, employeeId, role, TIMEZONE],
  )
  res.json({ stores: rows })
})

const storeBody = z.object({ name: z.string().trim().min(1).max(40), address: z.string().trim().max(80) })

// A new shop sells the same items with empty shelves, and takes money the same way as the shop it is created from.
storesRouter.post('/stores', requireRole('owner'), async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { name, address } = storeBody.parse(req.body)
  const id = await withTransaction(async (db) => {
    // An item created at the same moment waits for this lock (see POST /store/products), so no shop misses a row.
    await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE', [businessId])
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO stores (business_id, name, address, receipt_footer, receipt_header, receipt_language, tax_number)
       SELECT business_id, $2, $3, receipt_footer, receipt_header, receipt_language, tax_number FROM stores WHERE id = $1 RETURNING id`,
      [storeId, name, address],
    )
    const created = rows[0]!.id
    await db.query('INSERT INTO store_products (store_id, product_id) SELECT $1, id FROM products WHERE business_id = $2', [created, businessId])
    await db.query(
      `INSERT INTO payment_methods (store_id, name, kind, active, rounding_step_cents, rounding_rule)
       SELECT $1, name, kind, active, rounding_step_cents, rounding_rule FROM payment_methods WHERE store_id = $2 ORDER BY id`,
      [created, storeId],
    )
    await db.query('INSERT INTO tax_stores (tax_id, store_id) SELECT tax_id, $1 FROM tax_stores WHERE store_id = $2', [created, storeId])
    await db.query('INSERT INTO discount_stores (discount_id, store_id) SELECT discount_id, $1 FROM discount_stores WHERE store_id = $2', [
      created,
      storeId,
    ])
    return created
  })
  res.status(201).json({ id })
})
