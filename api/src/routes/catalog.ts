import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { TIMEZONE } from '../period.js'

// The back-office view of items: cost, alert level, archived ones. The till's own list stays in store.ts.
export const catalogRouter = Router()

const id = z.coerce.number().int().positive()
const cents = z.number().int().max(100_000_000)
const threeDecimals = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6
const quantity = z.number().min(-1_000_000).max(1_000_000).refine(threeDecimals, 'At most 3 decimals')
const positiveQuantity = z.number().nonnegative().max(1_000_000).refine(threeDecimals, 'At most 3 decimals')
/** An empty box in the form means "none", and two items without a reference are not duplicates. */
const reference = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .transform((text) => text || null)

const itemFields = z.object({
  name: z.string().trim().min(1).max(80),
  categoryId: z.number().int().positive().nullable(),
  priceCents: cents.positive().nullable(), // null: typed at the till
  costCents: cents.nonnegative().nullable(),
  soldBy: z.enum(['unit', 'weight']),
  sku: reference,
  barcode: reference,
  trackStock: z.boolean(),
  lowStockAt: positiveQuantity.nullable(),
})
const wholeUnits = (item: { soldBy: string; lowStockAt: number | null; stock?: number }) =>
  item.soldBy === 'weight' || (Number.isInteger(item.lowStockAt ?? 0) && Number.isInteger(item.stock ?? 0))
const createBody = itemFields.extend({ stock: positiveQuantity }).refine(wholeUnits, 'Whole units only')
// ponytail: two managers editing the same item at once, the last one wins; add a version check if it ever hurts.
const updateBody = itemFields.refine(wholeUnits, 'Whole units only')

/** Tracked items at or below their alert level; nothing left counts as an alert when no level is set. */
export const LOW_STOCK = 'track_stock AND archived_at IS NULL AND stock <= coalesce(low_stock_at, 0)'

const ITEM = `p.id, p.name, p.category_id AS "categoryId", c.name AS "categoryName", c.color AS "categoryColor",
  p.price_cents AS "priceCents", p.cost_cents AS "costCents", p.sold_by AS "soldBy", p.sku, p.barcode,
  p.stock::float AS stock, p.track_stock AS "trackStock", p.low_stock_at::float AS "lowStockAt",
  p.photo_id AS "photoId", p.archived_at IS NOT NULL AS archived, (${LOW_STOCK}) AS low`

const conflict = wordConflict({
  products_store_sku_key: ['sku_taken', 'Cette référence est déjà utilisée par un autre article, peut-être archivé'],
  products_store_barcode_key: ['barcode_taken', 'Ce code-barres est déjà utilisé par un autre article, peut-être archivé'],
  categories_store_name_key: ['category_exists', 'Une catégorie porte déjà ce nom'],
})

const itemNotFound = () => new HttpError(404, 'product_not_found', 'Article introuvable')

async function assertCategory(storeId: number, categoryId: number | null) {
  if (categoryId === null) return
  const { rowCount } = await pool.query('SELECT 1 FROM categories WHERE id = $1 AND store_id = $2', [categoryId, storeId])
  if (!rowCount) throw new HttpError(422, 'category_not_found', 'Cette catégorie n’existe plus')
}

const listQuery = z.object({
  search: z.string().trim().max(80).optional(),
  categoryId: id.optional(),
  status: z.enum(['selling', 'low', 'archived']).default('selling'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
const STATUS = { selling: 'p.archived_at IS NULL', low: LOW_STOCK, archived: 'p.archived_at IS NOT NULL' }

catalogRouter.get('/store/products', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { search, categoryId, status, page, limit } = listQuery.parse(req.query)
  const where = `p.store_id = $1 AND ${STATUS[status]}
       AND ($2::text IS NULL OR p.name ILIKE $2 OR c.name ILIKE $2 OR lower(p.sku) = lower($3) OR p.barcode = $3)
       AND ($4::int IS NULL OR p.category_id = $4)`
  const params = [storeId, search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null, search ?? null, categoryId ?? null]
  const [products, total, counts] = await Promise.all([
    // Shelf by shelf, in the order the categories were created. categoryCount is the whole shelf, even when a page cuts it.
    pool.query(
      `WITH week AS (
         SELECT i.product_id, sum(CASE WHEN t.kind = 'sale' THEN i.quantity ELSE -i.quantity END)::float AS sold
         FROM tickets t JOIN ticket_items i ON i.ticket_id = t.id
         WHERE t.store_id = $1 AND t.status = 'completed'
           AND t.created_at >= ((now() AT TIME ZONE $7)::date - 6)::timestamp AT TIME ZONE $7
         GROUP BY i.product_id
       )
       SELECT ${ITEM}, coalesce(week.sold, 0) AS "soldThisWeek", (count(*) OVER (PARTITION BY p.category_id))::int AS "categoryCount"
       FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN week ON week.product_id = p.id
       WHERE ${where} ORDER BY p.category_id NULLS LAST, lower(p.name), p.id LIMIT $5 OFFSET $6`,
      [...params, limit, (page - 1) * limit, TIMEZONE],
    ),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE ${where}`, params),
    // The whole catalog, whatever the search: what the tabs of the screen announce.
    pool.query(
      `SELECT (count(*) FILTER (WHERE archived_at IS NULL))::int AS selling, (count(*) FILTER (WHERE ${LOW_STOCK}))::int AS low,
              (count(*) FILTER (WHERE archived_at IS NOT NULL))::int AS archived
       FROM products WHERE store_id = $1`,
      [storeId],
    ),
  ])
  res.json({ products: products.rows, total: total.rows[0]!.n, counts: counts.rows[0] })
})

catalogRouter.get('/store/products/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${ITEM}, EXISTS (SELECT 1 FROM ticket_items i WHERE i.product_id = p.id) AS sold
     FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1 AND p.store_id = $2`,
    [id.parse(req.params.id), storeId],
  )
  if (!rows[0]) throw itemNotFound()
  res.json(rows[0])
})

catalogRouter.post('/store/products', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const item = createBody.parse(req.body)
  await assertCategory(storeId, item.categoryId)
  const { rows } = await pool
    .query<{ id: number }>(
      `INSERT INTO products (store_id, name, category_id, price_cents, cost_cents, sold_by, sku, barcode, track_stock, low_stock_at, stock)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        storeId,
        item.name,
        item.categoryId,
        item.priceCents,
        item.costCents,
        item.soldBy,
        item.sku,
        item.barcode,
        item.trackStock,
        item.lowStockAt,
        item.trackStock ? item.stock : 0,
      ],
    )
    .catch(conflict)
  res.status(201).json(rows[0])
})

// The stock is not part of the edit: saving a form opened an hour ago would erase the sales made since.
catalogRouter.put('/store/products/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const productId = id.parse(req.params.id)
  const item = updateBody.parse(req.body)
  await assertCategory(storeId, item.categoryId)
  await withTransaction(async (db) => {
    // FOR UPDATE: a sale of this item waits, so it cannot slip in between the check and the change of unit.
    const { rows: locked } = await db.query<{ sold_by: string }>('SELECT sold_by FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE', [
      productId,
      storeId,
    ])
    if (!locked[0]) throw itemNotFound()
    if (locked[0].sold_by !== item.soldBy) {
      // A second query on purpose: it sees a sale that was committed while we waited for the lock.
      const { rowCount } = await db.query('SELECT 1 FROM ticket_items WHERE product_id = $1 LIMIT 1', [productId])
      if (rowCount) throw new HttpError(409, 'sold_by_locked', 'Article déjà vendu : créez-en un autre pour changer entre unité et poids')
    }
    await db.query(
      `UPDATE products SET name = $2, category_id = $3, price_cents = $4, cost_cents = $5, sold_by = $6, sku = $7, barcode = $8,
              track_stock = $9, low_stock_at = $10 WHERE id = $1`,
      [productId, item.name, item.categoryId, item.priceCents, item.costCents, item.soldBy, item.sku, item.barcode, item.trackStock, item.lowStockAt],
    )
  }).catch(conflict)
  res.json({ id: productId })
})

// Either a movement (a delivery, a loss) added to whatever the stock is now, or a count that replaces it.
const stockBody = z.union([z.object({ add: quantity }).strict(), z.object({ count: positiveQuantity }).strict()])

// ponytail: no history of the adjustments; add a stock_movements table when someone asks "who changed it?".
catalogRouter.post('/store/products/:id/stock', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const productId = id.parse(req.params.id)
  const body = stockBody.parse(req.body)
  const value = 'add' in body ? body.add : body.count
  const stock = await withTransaction(async (db) => {
    const { rows } = await db.query<{ sold_by: string; track_stock: boolean }>(
      'SELECT sold_by, track_stock FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE',
      [productId, storeId],
    )
    const item = rows[0]
    if (!item) throw itemNotFound()
    if (!item.track_stock) throw new HttpError(422, 'stock_not_tracked', 'Le stock de cet article n’est pas suivi')
    if (item.sold_by === 'unit' && !Number.isInteger(value)) throw new HttpError(422, 'quantity_not_whole', 'Cet article se compte à l’unité')
    const updated = await db.query<{ stock: number }>(
      `UPDATE products SET stock = $2::numeric + CASE WHEN $3::boolean THEN stock ELSE 0 END WHERE id = $1 RETURNING stock::float AS stock`,
      [productId, value, 'add' in body],
    )
    return updated.rows[0]!.stock
  })
  res.json({ stock })
})

// Never deleted: old tickets point to the item. Archived, it leaves the till and the alerts.
catalogRouter.put('/store/products/:id/archived', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { archived } = z.object({ archived: z.boolean() }).parse(req.body)
  const { rowCount } = await pool.query(
    'UPDATE products SET archived_at = CASE WHEN $3::boolean THEN coalesce(archived_at, now()) END WHERE id = $1 AND store_id = $2',
    [id.parse(req.params.id), storeId, archived],
  )
  if (!rowCount) throw itemNotFound()
  res.status(204).end()
})

const categoryBody = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/),
})
const categoryNotFound = () => new HttpError(404, 'category_not_found', 'Catégorie introuvable')

catalogRouter.post('/categories', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { name, color } = categoryBody.parse(req.body)
  const { rows } = await pool
    .query('INSERT INTO categories (store_id, name, color) VALUES ($1, $2, $3) RETURNING id, name, color', [storeId, name, color])
    .catch(conflict)
  res.status(201).json(rows[0])
})

catalogRouter.put('/categories/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { name, color } = categoryBody.parse(req.body)
  const { rows } = await pool
    .query('UPDATE categories SET name = $3, color = $4 WHERE id = $1 AND store_id = $2 RETURNING id, name, color', [
      id.parse(req.params.id),
      storeId,
      name,
      color,
    ])
    .catch(conflict)
  if (!rows[0]) throw categoryNotFound()
  res.json(rows[0])
})

catalogRouter.delete('/categories/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const categoryId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query('SELECT 1 FROM categories WHERE id = $1 AND store_id = $2 FOR UPDATE', [categoryId, storeId])
    if (!rowCount) throw categoryNotFound()
    await db.query('UPDATE products SET category_id = NULL WHERE category_id = $1', [categoryId]) // the items stay in sale
    await db.query('DELETE FROM categories WHERE id = $1', [categoryId])
  })
  res.status(204).end()
})
