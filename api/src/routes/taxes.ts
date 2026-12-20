import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { SERVICES } from '../kitchen.js'

export const taxesRouter = Router()

const body = z.object({
  name: z.string().trim().min(1).max(40),
  rate: z.number().int().min(1).max(10_000), // hundredths of a percent
  included: z.boolean(),
  byDefault: z.boolean(),
  storeIds: z.array(z.number().int().positive()).max(100),
  services: z
    .array(z.enum(SERVICES))
    .min(1)
    .default([...SERVICES]), // a tax may spare what is taken away
  everyItem: z.boolean().default(false), // also ticks it on every item already there
})
const conflict = wordConflict({ taxes_name_key: ['tax_exists', 'Une taxe porte déjà ce nom'] })
const notFound = () => new HttpError(404, 'tax_not_found', 'Taxe introuvable')
const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id

taxesRouter.get('/taxes', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT x.id, x.name, x.rate, x.included, x.by_default AS "byDefault", x.services,
            ARRAY(SELECT store_id FROM tax_stores WHERE tax_id = x.id ORDER BY store_id) AS "storeIds",
            (SELECT count(*)::int FROM product_taxes pt JOIN products p ON p.id = pt.product_id WHERE pt.tax_id = x.id AND p.archived_at IS NULL) AS "itemCount"
     FROM taxes x WHERE x.business_id = $1 AND x.archived_at IS NULL ORDER BY lower(x.name)`,
    [authOf(res.locals).businessId],
  )
  res.json({ taxes: rows })
})

async function writeShops(db: pg.PoolClient, businessId: number, taxId: number, { storeIds, everyItem }: z.infer<typeof body>) {
  await db.query('DELETE FROM tax_stores WHERE tax_id = $1', [taxId])
  // Only shops of this business: another one is silently left out, it was never on the screen.
  await db.query('INSERT INTO tax_stores (tax_id, store_id) SELECT $1, id FROM stores WHERE business_id = $2 AND id = ANY($3::int[])', [
    taxId,
    businessId,
    storeIds,
  ])
  if (everyItem) {
    await db.query('INSERT INTO product_taxes (product_id, tax_id) SELECT id, $1 FROM products WHERE business_id = $2 ON CONFLICT DO NOTHING', [
      taxId,
      businessId,
    ])
  }
}

// The owner only: a tax changes what every customer pays, in every shop.
taxesRouter.post('/taxes', requireRole('owner'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const tax = body.parse(req.body)
  const id = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>(
      'INSERT INTO taxes (business_id, name, rate, included, by_default, services) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [businessId, tax.name, tax.rate, tax.included, tax.byDefault, tax.services],
    )
    await writeShops(db, businessId, rows[0]!.id, tax)
    return rows[0]!.id
  }).catch(conflict)
  res.status(201).json({ id })
})

taxesRouter.put('/taxes/:id', requireRole('owner'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const id = idOf(req.params)
  const tax = body.parse(req.body)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      'UPDATE taxes SET name = $3, rate = $4, included = $5, by_default = $6, services = $7 WHERE id = $1 AND business_id = $2 AND archived_at IS NULL',
      [id, businessId, tax.name, tax.rate, tax.included, tax.byDefault, tax.services],
    )
    if (!rowCount) throw notFound()
    await writeShops(db, businessId, id, tax)
  }).catch(conflict)
  res.json({ id })
})

// Old tickets point to it: it leaves the till, not the past.
taxesRouter.delete('/taxes/:id', requireRole('owner'), async (req, res) => {
  const { rowCount } = await pool.query('UPDATE taxes SET archived_at = now() WHERE id = $1 AND business_id = $2 AND archived_at IS NULL', [
    idOf(req.params),
    authOf(res.locals).businessId,
  ])
  if (!rowCount) throw notFound()
  res.status(204).end()
})
