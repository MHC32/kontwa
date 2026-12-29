import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { quantitySchema } from '../stock.js'
import { addItems, assertCategory, assertNeverSold, catalogConflict, cents, itemNotFound, reference, wholeUnits } from './catalog.js'

// An item in several versions (sizes, colours). A version is a product like any other; only what they share is handled here.
export const familiesRouter = Router()

const MAX_VARIANTS = 200
const id = z.coerce.number().int().positive()
const word = z.string().trim().min(1).max(30)
const words = z.array(word).min(1).max(3)
/** "Rouge" and "rouge" are one colour. */
const key = (values: string[]) => JSON.stringify(values.map((v) => v.toLowerCase()))
const distinct = (values: string[]) => new Set(values.map((v) => v.toLowerCase())).size === values.length

const shared = z.object({
  name: z.string().trim().min(1).max(80),
  categoryId: z.number().int().positive().nullable(),
  soldBy: z.enum(['unit', 'weight']),
  trackStock: z.boolean(),
  options: words.refine(distinct, 'Duplicate option'),
})
const variant = z.object({
  optionValues: words,
  priceCents: cents.positive().nullable(),
  costCents: cents.nonnegative().nullable(),
  sku: reference,
  barcode: reference,
  lowStockAt: quantitySchema.nullable(),
  stock: quantitySchema,
})
const variants = z
  .array(variant)
  .min(1)
  .max(MAX_VARIANTS)
  .refine((list) => new Set(list.map((v) => key(v.optionValues))).size === list.length, 'Duplicate variant')

type Family = Omit<z.infer<typeof shared>, 'options'>
type Variant = z.infer<typeof variant>

/** What the shelf, the till and the receipt call one version. */
const label = (name: string, values: string[]) => `${name} (${values.join(', ')})`

/** The versions as plain items, once each has been checked against its family. */
function asItems(family: Family, options: string[], list: Variant[]) {
  return list.map((v) => {
    const item = { ...v, ...family, name: label(family.name, v.optionValues) }
    if (v.optionValues.length !== options.length) throw new HttpError(422, 'variant_incomplete', `Chaque variante doit dire : ${options.join(', ')}`)
    if (!wholeUnits(item)) throw new HttpError(422, 'quantity_not_whole', `${item.name} se compte à l’unité`)
    return item
  })
}

const familyNotFound = () => new HttpError(404, 'family_not_found', 'Article introuvable')

type Version = { id: number; optionValues: string[] } & Omit<Family, 'name'>

/**
 * The family, then its versions in id order, like everything that locks items.
 * Adding a version only reads the others: holding them too could block a shop being opened, which holds the business and wants the items.
 */
async function lockFamily(db: pg.PoolClient, businessId: number, familyId: number, versionsToo: boolean) {
  const { rows } = await db.query<{ name: string; options: string[] }>(
    'SELECT name, options FROM product_families WHERE id = $1 AND business_id = $2 FOR UPDATE',
    [familyId, businessId],
  )
  if (!rows[0]) throw familyNotFound()
  const { rows: versions } = await db.query<Version>(
    `SELECT id, option_values AS "optionValues", category_id AS "categoryId", sold_by AS "soldBy", track_stock AS "trackStock"
     FROM products WHERE family_id = $1 ORDER BY id ${versionsToo ? 'FOR UPDATE' : ''}`,
    [familyId],
  )
  return { ...rows[0], versions }
}

familiesRouter.post('/store/families', requireRight('items'), async (req, res) => {
  const me = authOf(res.locals)
  const { options, variants: list, ...family } = shared.extend({ variants }).parse(req.body)
  const items = asItems(family, options, list)
  await assertCategory(me.businessId, family.categoryId)
  const created = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>('INSERT INTO product_families (business_id, name, options) VALUES ($1, $2, $3) RETURNING id', [
      me.businessId,
      family.name,
      options,
    ])
    await addItems(db, me, items, rows[0]!.id)
    return rows[0]!.id
  }).catch(catalogConflict)
  res.status(201).json({ id: created })
})

// An item already in sale gets a second version: it becomes the first one, and keeps its sales, its stock and its barcode.
familiesRouter.post('/store/products/:id/family', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const productId = id.parse(req.params.id)
  const body = z
    .object({ options: shared.shape.options, optionValues: words })
    .refine((b) => b.options.length === b.optionValues.length, 'One value per option')
    .parse(req.body)
  const created = await withTransaction(async (db) => {
    const { rows } = await db.query<{ name: string; family_id: number | null }>(
      'SELECT name, family_id FROM products WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [productId, businessId],
    )
    const item = rows[0]
    if (!item) throw itemNotFound()
    const { rowCount: recipe } = await db.query('SELECT 1 FROM product_components WHERE product_id = $1', [productId])
    if (recipe) throw new HttpError(422, 'variant_not_composite', 'Un article composé ne peut pas avoir de variantes')
    if (item.family_id !== null) throw new HttpError(409, 'already_variant', 'Cet article a déjà des variantes')
    const { rows: family } = await db.query<{ id: number }>(
      'INSERT INTO product_families (business_id, name, options) VALUES ($1, $2, $3) RETURNING id',
      [businessId, item.name, body.options],
    )
    await db.query('UPDATE products SET family_id = $2, option_values = $3, name = $4 WHERE id = $1', [
      productId,
      family[0]!.id,
      body.optionValues,
      label(item.name, body.optionValues),
    ])
    return family[0]!.id
  })
  res.status(201).json({ id: created })
})

familiesRouter.get('/store/families/:id', requireRole('manager'), async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT f.id, f.name, f.options, v.*
     FROM product_families f, LATERAL (
       SELECT min(p.category_id) AS "categoryId", min(p.sold_by) AS "soldBy", bool_and(p.track_stock) AS "trackStock",
              EXISTS (SELECT 1 FROM ticket_items i JOIN products x ON x.id = i.product_id WHERE x.family_id = f.id) AS sold,
              json_agg(json_build_object('id', p.id, 'optionValues', p.option_values, 'priceCents', coalesce(sp.price_cents, p.price_cents),
                                         'costCents', p.cost_cents, 'stock', sp.stock::float, 'photoId', p.photo_id,
                                         'archived', p.archived_at IS NOT NULL) ORDER BY p.id) AS variants
       FROM products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $3 WHERE p.family_id = f.id) v
     WHERE f.id = $1 AND f.business_id = $2`,
    [id.parse(req.params.id), businessId, storeId],
  )
  if (!rows[0]) throw familyNotFound()
  res.json(rows[0])
})

// What every version shares, written on each of them. Old tickets keep the name they were printed with.
familiesRouter.put('/store/families/:id', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const familyId = id.parse(req.params.id)
  const { options, ...family } = shared.parse(req.body)
  await assertCategory(businessId, family.categoryId)
  await withTransaction(async (db) => {
    const before = await lockFamily(db, businessId, familyId, true)
    if (options.length !== before.options.length) throw new HttpError(422, 'options_fixed', 'Le nombre d’options ne change plus')
    const ids = before.versions.map((v) => v.id)
    if (before.versions.some((v) => v.soldBy !== family.soldBy)) await assertNeverSold(db, ids)
    await db.query('UPDATE product_families SET name = $2, options = $3 WHERE id = $1', [familyId, family.name, options])
    await db.query(
      `UPDATE products p SET name = n.name, category_id = $3, sold_by = $4, track_stock = $5
       FROM unnest($1::int[], $2::text[]) AS n(id, name) WHERE p.id = n.id`,
      [ids, before.versions.map((v) => label(family.name, v.optionValues)), family.categoryId, family.soldBy, family.trackStock],
    )
  })
  res.json({ id: familyId })
})

familiesRouter.post('/store/families/:id/variants', requireRight('items'), async (req, res) => {
  const me = authOf(res.locals)
  const familyId = id.parse(req.params.id)
  const { variants: list } = z.object({ variants }).parse(req.body)
  const ids = await withTransaction(async (db) => {
    const { name, options, versions } = await lockFamily(db, me.businessId, familyId, false)
    const known = new Set(versions.map((v) => key(v.optionValues)))
    const twice = list.find((v) => known.has(key(v.optionValues)))
    if (twice) throw new HttpError(409, 'variant_exists', `${label(name, twice.optionValues)} existe déjà, peut-être archivé`)
    if (versions.length + list.length > MAX_VARIANTS) throw new HttpError(422, 'too_many_variants', `${MAX_VARIANTS} variantes au plus`)
    const { categoryId, soldBy, trackStock } = versions[0]!
    const ids = await addItems(db, me, asItems({ name, categoryId, soldBy, trackStock }, options, list), familyId)
    // A new size takes the same extras as the others.
    await db.query(
      'INSERT INTO product_modifiers (product_id, group_id) SELECT p, group_id FROM unnest($1::int[]) p, product_modifiers WHERE product_id = $2',
      [ids, versions[0]!.id],
    )
    // And pays the same taxes, rather than the usual ones of a new item.
    await db.query('DELETE FROM product_taxes WHERE product_id = ANY($1::int[])', [ids])
    await db.query('INSERT INTO product_taxes (product_id, tax_id) SELECT p, tax_id FROM unnest($1::int[]) p, product_taxes WHERE product_id = $2', [
      ids,
      versions[0]!.id,
    ])
    return ids
  }).catch(catalogConflict)
  res.status(201).json({ ids })
})

familiesRouter.put('/store/families/:id/archived', requireRight('items'), async (req, res) => {
  const { archived } = z.object({ archived: z.boolean() }).parse(req.body)
  const { businessId } = authOf(res.locals)
  const familyId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      'UPDATE products SET archived_at = CASE WHEN $3::boolean THEN coalesce(archived_at, now()) END WHERE family_id = $1 AND business_id = $2',
      [familyId, businessId, archived],
    )
    if (!rowCount) throw familyNotFound()
    if (archived)
      await db.query(
        'UPDATE store_products SET favorite = false WHERE favorite AND product_id IN (SELECT id FROM products WHERE family_id = $1 AND business_id = $2)',
        [familyId, businessId],
      )
  })
  res.status(204).end()
})
