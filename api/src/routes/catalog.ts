import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, authOf, requireRight, requireRole } from '../auth.js'
import { COST, componentsSchema, setComponents, startCost } from '../components.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { linkIdsSchema, setLinks } from '../links.js'
import { MODIFIER_IDS } from '../modifiers.js'
import { TIMEZONE } from '../period.js'
import { assertCountable, lockProducts, moveStock, noteSchema, quantitySchema } from '../stock.js'
import { TAX_IDS } from '../taxes.js'
import { MY_STORES } from './stores.js'

// The back-office view of items: cost, alert level, archived ones. The till's own list stays in store.ts.
export const catalogRouter = Router()

const id = z.coerce.number().int().positive()
export const cents = z.number().int().max(100_000_000)
/** An empty box in the form means "none", and two items without a reference are not duplicates. */
export const reference = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .transform((text) => text || null)

export const itemFields = z.object({
  name: z.string().trim().min(1).max(80),
  categoryId: z.number().int().positive().nullable(),
  priceCents: cents.positive().nullable(), // null: typed at the till
  costCents: cents.nonnegative().nullable(),
  soldBy: z.enum(['unit', 'weight']),
  sku: reference,
  barcode: reference,
  trackStock: z.boolean(),
  lowStockAt: quantitySchema.nullable(),
  idealStock: quantitySchema.nullable().default(null),
  description: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .default(null)
    .transform((text) => text || null),
  color: z
    .string()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/)
    .nullable()
    .default(null),
  components: componentsSchema.default([]),
  modifierIds: linkIdsSchema.default([]),
  taxIds: linkIdsSchema.optional(), // left out: the usual taxes for a new item, no change for an old one
  favorite: z.boolean().optional(), // in the open shop; left out: not one for a new item, no change for an old one
})
/** Sold by the piece. With a stock of its own it is made ahead; without, a sale takes its components. */
const composite = (item: { components: unknown[]; soldBy: string }) => !item.components.length || item.soldBy === 'unit'
/** ponytail: an extra costs so much per piece; by the kilo it would need a price of its own. */
const byThePiece = (item: { modifierIds: unknown[]; soldBy: string }) => !item.modifierIds.length || item.soldBy === 'unit'
const COMPOSITE = 'A composite item is sold by the unit'
export const wholeUnits = (item: { soldBy: string; lowStockAt: number | null; idealStock?: number | null; stock?: number }) =>
  item.soldBy === 'weight' || [item.lowStockAt, item.idealStock, item.stock].every((n) => Number.isInteger(n ?? 0))
const createBody = itemFields
  .extend({ stock: quantitySchema })
  .refine(wholeUnits, 'Whole units only')
  .refine(composite, COMPOSITE)
  .refine(byThePiece, 'Extras by the piece')
// ponytail: two managers editing the same item at once, the last one wins; add a version check if it ever hurts.
const updateBody = itemFields.refine(wholeUnits, 'Whole units only').refine(composite, COMPOSITE).refine(byThePiece, 'Extras by the piece')

/** An item and its row in the open shop ($1). */
const SHELF = `products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $1 LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN product_families f ON f.id = p.family_id`

/** Tracked items at or below their alert level; nothing left counts as an alert when no level is set. */
export const LOW_STOCK = 'sp.available AND p.track_stock AND p.archived_at IS NULL AND sp.stock <= coalesce(sp.low_stock_at, 0)'

const ITEM = `p.id, p.name, p.category_id AS "categoryId", c.name AS "categoryName", c.color AS "categoryColor",
  coalesce(sp.price_cents, p.price_cents) AS "priceCents", ${COST} AS "costCents", p.sold_by AS "soldBy", p.sku, p.barcode,
  sp.stock::float AS stock, sp.available, p.track_stock AS "trackStock", sp.low_stock_at::float AS "lowStockAt", sp.ideal_stock::float AS "idealStock",
  p.photo_id AS "photoId", p.description, p.color, p.archived_at IS NOT NULL AS archived, (${LOW_STOCK}) AS low, sp.favorite,
  p.family_id AS "familyId", f.name AS "familyName", p.option_values AS "optionValues",
  EXISTS (SELECT 1 FROM product_components pc WHERE pc.product_id = p.id) AS composite, ${MODIFIER_IDS} AS "modifierIds", ${TAX_IDS} AS "taxIds"`

export const catalogConflict = wordConflict({
  products_store_sku_key: ['sku_taken', 'Cette référence est déjà utilisée par un autre article, peut-être archivé'],
  products_store_barcode_key: ['barcode_taken', 'Ce code-barres est déjà utilisé par un autre article, peut-être archivé'],
  products_family_values_key: ['variant_exists', 'Cette variante existe déjà, peut-être archivée'],
  categories_store_name_key: ['category_exists', 'Une catégorie porte déjà ce nom'],
})

export const itemNotFound = () => new HttpError(404, 'product_not_found', 'Article introuvable')

/** What a till shows on its first tab. Loyverse keeps as many: more would no longer fit on one screen. */
export const MAX_FAVORITES = 30
/** The favorite asked for ($n, null: unchanged), for an item the till of the shop shows: a hidden one would hold a place for nothing. */
export const favoriteSet = (n: number) => `favorite = coalesce($${n}, sp.favorite) AND sp.available AND p.archived_at IS NULL`

/**
 * Called once the favorites are written, before the end of the transaction. The lock makes two managers who tick the 30th at once
 * wait for each other, and the count, a statement of its own, sees what the first one saved. NO KEY: a sale in the shop does not wait.
 */
export async function assertFavorites(db: pg.PoolClient, storeId: number) {
  await db.query('SELECT 1 FROM stores WHERE id = $1 FOR NO KEY UPDATE', [storeId])
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM store_products WHERE store_id = $1 AND favorite', [storeId])
  if (rows[0]!.n > MAX_FAVORITES)
    throw new HttpError(422, 'too_many_favorites', `${MAX_FAVORITES} favoris au plus par magasin : retirez-en un avant d’en ajouter un autre`)
}

export async function assertCategory(businessId: number, categoryId: number | null) {
  if (categoryId === null) return
  const { rowCount } = await pool.query('SELECT 1 FROM categories WHERE id = $1 AND business_id = $2', [categoryId, businessId])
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
  const where = `${STATUS[status]}
       AND ($2::text IS NULL OR p.name ILIKE $2 OR c.name ILIKE $2 OR lower(p.sku) = lower($3) OR p.barcode = $3)
       AND ($4::int IS NULL OR p.category_id = $4)`
  const params = [storeId, search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null, search ?? null, categoryId ?? null]
  const [products, total, counts] = await Promise.all([
    // Shelf by shelf, in the order the categories were created; the versions of an item together, in the order they were added (S, M, L). categoryCount is the whole shelf, even when a page cuts it.
    pool.query(
      `WITH week AS (
         SELECT i.product_id, sum(CASE WHEN t.kind = 'sale' THEN i.quantity ELSE -i.quantity END)::float AS sold
         FROM tickets t JOIN ticket_items i ON i.ticket_id = t.id
         WHERE t.store_id = $1 AND t.status = 'completed'
           AND t.created_at >= ((now() AT TIME ZONE $7)::date - 6)::timestamp AT TIME ZONE $7
         GROUP BY i.product_id
       )
       SELECT ${ITEM}, coalesce(week.sold, 0) AS "soldThisWeek", (count(*) OVER (PARTITION BY p.category_id))::int AS "categoryCount"
       FROM ${SHELF} LEFT JOIN week ON week.product_id = p.id
       WHERE ${where} ORDER BY p.category_id NULLS LAST, lower(coalesce(f.name, p.name)), p.family_id, p.id LIMIT $5 OFFSET $6`,
      [...params, limit, (page - 1) * limit, TIMEZONE],
    ),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${SHELF} WHERE ${where}`, params),
    // The whole catalog, whatever the search: what the tabs of the screen announce.
    pool.query(
      `SELECT (count(*) FILTER (WHERE archived_at IS NULL))::int AS selling, (count(*) FILTER (WHERE ${LOW_STOCK}))::int AS low,
              (count(*) FILTER (WHERE archived_at IS NOT NULL))::int AS archived
       FROM ${SHELF}`,
      [storeId],
    ),
  ])
  res.json({ products: products.rows, total: total.rows[0]!.n, counts: counts.rows[0] })
})

catalogRouter.get('/store/products/:id', requireRole('manager'), async (req, res) => {
  const { businessId, employeeId, storeId, role } = authOf(res.locals)
  // basePriceCents is the price common to every shop; priceCents is what this one charges.
  const { rows } = await pool.query(
    `SELECT ${ITEM}, p.price_cents AS "basePriceCents", EXISTS (SELECT 1 FROM ticket_items i WHERE i.product_id = p.id) AS sold,
            (SELECT coalesce(json_agg(json_build_object('quantity', pc.quantity::float, 'item', json_build_object(
                      'id', x.id, 'name', x.name, 'photoId', x.photo_id, 'soldBy', x.sold_by, 'trackStock', x.track_stock,
                      'costCents', x.cost_cents, 'stock', xs.stock::float)) ORDER BY x.name), '[]')
             FROM product_components pc JOIN products x ON x.id = pc.component_id JOIN store_products xs ON xs.product_id = x.id AND xs.store_id = $1
             WHERE pc.product_id = p.id) AS components
     FROM ${SHELF} WHERE p.id = $2`,
    [storeId, id.parse(req.params.id)],
  )
  if (!rows[0]) throw itemNotFound()
  const { rows: stores } = await pool.query(
    `SELECT s.id AS "storeId", s.name, o.stock::float AS stock, o.low_stock_at::float AS "lowStockAt", o.ideal_stock::float AS "idealStock", o.price_cents AS "priceCents", o.available, o.favorite
     FROM stores s JOIN store_products o ON o.store_id = s.id AND o.product_id = $4 WHERE ${MY_STORES} ORDER BY s.id`,
    [businessId, employeeId, role, rows[0].id],
  )
  res.json({ ...rows[0], stores })
})

const shelfBody = z.object({
  priceCents: cents.positive().nullable(),
  lowStockAt: quantitySchema.nullable(),
  idealStock: quantitySchema.nullable().default(null),
  available: z.boolean(),
})

// What differs in one shop: its own price, its alert level, or not sold there at all.
catalogRouter.put('/store/products/:id/stores/:storeId', requireRight('items'), async (req, res) => {
  const { businessId, employeeId, role } = authOf(res.locals)
  const body = shelfBody.parse(req.body)
  const { rowCount } = await pool.query(
    // Not sold here any more: not a favorite either, or it would hold one of the places without showing.
    `UPDATE store_products sp SET price_cents = $6, low_stock_at = $7, available = $8, ideal_stock = $9, favorite = sp.favorite AND $8 FROM stores s
     WHERE s.id = sp.store_id AND ${MY_STORES} AND sp.store_id = $4 AND sp.product_id = $5`,
    [
      businessId,
      employeeId,
      role,
      id.parse(req.params.storeId),
      id.parse(req.params.id),
      body.priceCents,
      body.lowStockAt,
      body.available,
      body.idealStock,
    ],
  )
  if (!rowCount) throw itemNotFound()
  res.status(204).end()
})

type NewItem = Omit<z.infer<typeof createBody>, 'components' | 'modifierIds' | 'taxIds'>

type Details = 'description' | 'color' | 'idealStock' | 'favorite'

/** Puts new items on the shelves of every shop. The stock and the favorite typed in the form are the ones of the open shop: the caller checks the favorites. */
export async function addItems(
  db: pg.PoolClient,
  { businessId, storeId, employeeId }: Auth,
  items: Array<Omit<NewItem, Details> & Partial<Pick<NewItem, Details>> & { optionValues?: string[] }>,
  familyId: number | null = null,
): Promise<number[]> {
  // A shop opened at the same moment waits here (see POST /stores): it will find these items.
  await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR SHARE', [businessId])
  const ids: number[] = []
  for (const item of items) {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO products (business_id, name, category_id, price_cents, cost_cents, sold_by, sku, barcode, track_stock, family_id, option_values, description, color)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        businessId,
        item.name,
        item.categoryId,
        item.priceCents,
        item.costCents,
        item.soldBy,
        item.sku,
        item.barcode,
        item.trackStock,
        familyId,
        item.optionValues ?? null,
        item.description ?? null,
        item.color ?? null,
      ],
    )
    const productId = rows[0]!.id
    await db.query(
      'INSERT INTO store_products (store_id, product_id, low_stock_at, ideal_stock, favorite) SELECT id, $2, $3, $4, id = $5 AND $6 FROM stores WHERE business_id = $1',
      [businessId, productId, item.lowStockAt, item.idealStock ?? null, storeId, item.favorite ?? false],
    )
    await db.query(
      'INSERT INTO product_taxes (product_id, tax_id) SELECT $1, id FROM taxes WHERE business_id = $2 AND by_default AND archived_at IS NULL',
      [productId, businessId],
    )
    if (item.stock > 0) await moveStock(db, { storeId, productId, quantity: item.stock, reason: 'initial', employeeId })
    ids.push(productId)
  }
  return ids
}

catalogRouter.post('/store/products', requireRight('items'), async (req, res) => {
  const me = authOf(res.locals)
  const item = createBody.parse(req.body)
  await assertCategory(me.businessId, item.categoryId)
  const created = await withTransaction(async (db) => {
    const [productId] = (await addItems(db, me, [item])) as [number]
    await setComponents(db, me.businessId, productId, item.components)
    await startCost(db, productId)
    await setLinks(db, 'modifier', me.businessId, productId, item.modifierIds)
    if (item.taxIds) await setLinks(db, 'tax', me.businessId, productId, item.taxIds)
    if (item.favorite) await assertFavorites(db, me.storeId)
    return productId
  }).catch(catalogConflict)
  res.status(201).json({ id: created })
})

/** Kilos cannot become units once sold: past quantities would change meaning. The items must be locked FOR UPDATE by the caller. */
export async function assertNeverSold(db: pg.PoolClient, productIds: number[]) {
  // A query of its own on purpose: it sees a sale that was committed while we waited for the lock.
  const { rowCount } = await db.query('SELECT 1 FROM ticket_items WHERE product_id = ANY($1::int[]) LIMIT 1', [productIds])
  if (rowCount) throw new HttpError(409, 'sold_by_locked', 'Article déjà vendu : créez-en un autre pour changer entre unité et poids')
}

// The stock is not part of the edit: saving a form opened an hour ago would erase the sales made since.
catalogRouter.put('/store/products/:id', requireRight('items'), async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const productId = id.parse(req.params.id)
  const item = updateBody.parse(req.body)
  await assertCategory(businessId, item.categoryId)
  await withTransaction(async (db) => {
    await setComponents(db, businessId, productId, item.components) // first: it locks the item and its components in order
    // FOR UPDATE: a sale of this item waits, so it cannot slip in between the check and the change of unit.
    const { rows: locked } = await db.query<{ soldBy: 'unit' | 'weight'; familyId: number | null; costCents: number | null }>(
      'SELECT sold_by AS "soldBy", family_id AS "familyId", cost_cents AS "costCents" FROM products WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [productId, businessId],
    )
    const before = locked[0]
    if (!before) throw itemNotFound()
    if (before.familyId !== null) {
      // The name, the shelf, the unit and the tracking of a version are its family's: what this form says of them is left aside.
      if (!wholeUnits({ ...item, soldBy: before.soldBy })) throw new HttpError(422, 'quantity_not_whole', 'Cet article se compte à l’unité')
      await db.query('UPDATE products SET price_cents = $2, cost_cents = $3, sku = $4, barcode = $5 WHERE id = $1', [
        productId,
        item.priceCents,
        item.costCents,
        item.sku,
        item.barcode,
      ])
    } else {
      if (before.soldBy !== item.soldBy) await assertNeverSold(db, [productId])
      const madeAhead = item.components.length > 0 && item.trackStock // its cost comes from the batches, not from the form
      await db.query(
        `UPDATE products SET name = $2, category_id = $3, price_cents = $4, cost_cents = $5, sold_by = $6, sku = $7, barcode = $8,
                track_stock = $9 WHERE id = $1`,
        [
          productId,
          item.name,
          item.categoryId,
          item.priceCents,
          madeAhead ? before.costCents : item.costCents,
          item.soldBy,
          item.sku,
          item.barcode,
          item.trackStock,
        ],
      )
      if (madeAhead) await startCost(db, productId)
    }
    await db.query('UPDATE products SET description = $2, color = $3 WHERE id = $1', [productId, item.description, item.color])
    await setLinks(db, 'modifier', businessId, productId, item.modifierIds)
    if (item.taxIds) await setLinks(db, 'tax', businessId, productId, item.taxIds)
    await db.query(
      `UPDATE store_products sp SET low_stock_at = $3, ideal_stock = $4, ${favoriteSet(5)}
       FROM products p WHERE p.id = sp.product_id AND sp.store_id = $1 AND sp.product_id = $2`,
      [storeId, productId, item.lowStockAt, item.idealStock, item.favorite ?? null],
    )
    if (item.favorite) await assertFavorites(db, storeId)
  }).catch(catalogConflict)
  res.json({ id: productId })
})

// A movement (delivery, loss, breakage) adds to whatever the stock is now; a count replaces it.
const stockBody = z
  .object({
    reason: z.enum(['receipt', 'loss', 'breakage', 'count']),
    quantity: quantitySchema,
    note: noteSchema,
    clientId: z.uuid().optional(), // made by the screen: a form sent twice counts once
  })
  .refine((body) => body.reason === 'count' || body.quantity > 0, 'Quantity required')

catalogRouter.post('/store/products/:id/stock', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const productId = id.parse(req.params.id)
  const { reason, quantity, note, clientId } = stockBody.parse(req.body)
  const stock = await withTransaction(async (db) => {
    const item = assertCountable((await lockProducts(db, { businessId, storeId }, [productId])).get(productId), quantity)
    // The item is locked: a second copy of the same form arrives here only once the first is written.
    if (clientId) {
      const { rowCount } = await db.query('SELECT 1 FROM stock_movements WHERE client_id = $1 AND product_id = $2 AND store_id = $3', [
        clientId,
        productId,
        storeId,
      ])
      if (rowCount) return item.stock
    }
    const moved = reason === 'count' ? quantity - item.stock : reason === 'receipt' ? quantity : -quantity
    return (await moveStock(db, { storeId, productId, quantity: moved, reason, employeeId, note, clientId })) ?? item.stock
  })
  res.json({ stock })
})

// Never deleted: old tickets point to the item. Archived, it leaves the till, the alerts and the favorites of every shop.
catalogRouter.put('/store/products/:id/archived', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { archived } = z.object({ archived: z.boolean() }).parse(req.body)
  const productId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      'UPDATE products SET archived_at = CASE WHEN $3::boolean THEN coalesce(archived_at, now()) END WHERE id = $1 AND business_id = $2',
      [productId, businessId, archived],
    )
    if (!rowCount) throw itemNotFound()
    if (archived) await db.query('UPDATE store_products SET favorite = false WHERE product_id = $1 AND favorite', [productId])
  })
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

catalogRouter.post('/categories', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { name, color } = categoryBody.parse(req.body)
  const { rows } = await pool
    .query('INSERT INTO categories (business_id, name, color) VALUES ($1, $2, $3) RETURNING id, name, color', [businessId, name, color])
    .catch(catalogConflict)
  res.status(201).json(rows[0])
})

catalogRouter.put('/categories/:id', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { name, color } = categoryBody.parse(req.body)
  const { rows } = await pool
    .query('UPDATE categories SET name = $3, color = $4 WHERE id = $1 AND business_id = $2 RETURNING id, name, color', [
      id.parse(req.params.id),
      businessId,
      name,
      color,
    ])
    .catch(catalogConflict)
  if (!rows[0]) throw categoryNotFound()
  res.json(rows[0])
})

catalogRouter.delete('/categories/:id', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const categoryId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query('SELECT 1 FROM categories WHERE id = $1 AND business_id = $2 FOR UPDATE', [categoryId, businessId])
    if (!rowCount) throw categoryNotFound()
    await db.query('UPDATE products SET category_id = NULL WHERE category_id = $1', [categoryId]) // the items stay in sale
    await db.query('DELETE FROM categories WHERE id = $1', [categoryId])
  })
  res.status(204).end()
})
