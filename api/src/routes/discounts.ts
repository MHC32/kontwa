import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'

// The price cuts a till may give: chosen from a list, never typed, so a seller cannot invent one.
export const discountsRouter = Router()

const body = z
  .object({
    name: z.string().trim().min(1).max(40),
    kind: z.enum(['percent', 'amount']),
    value: z.number().int().positive().max(100_000_000), // hundredths of a percent, or cents
    restricted: z.boolean().default(false),
    storeIds: z.array(z.number().int().positive()).max(200).optional(), // left out: every shop, or no change
  })
  .refine((d) => d.kind === 'amount' || d.value < 10_000, { message: 'Below 100 %', path: ['value'] })
type Discount = z.infer<typeof body>
const COLUMNS = 'id, name, kind, value, restricted'
const conflict = wordConflict({ discounts_name_key: ['discount_exists', 'Une remise porte déjà ce nom'] })
const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id
const notFound = () => new HttpError(404, 'discount_not_found', 'Remise introuvable')

// What the till of this shop may give.
discountsRouter.get('/discounts', async (_req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM discounts d WHERE business_id = $1 AND archived_at IS NULL
       AND EXISTS (SELECT 1 FROM discount_stores WHERE discount_id = d.id AND store_id = $2) ORDER BY lower(name)`,
    [businessId, storeId],
  )
  res.json({ discounts: rows })
})

// The back-office view: those of the other shops too.
discountsRouter.get('/store/discounts', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}, ARRAY(SELECT store_id FROM discount_stores WHERE discount_id = d.id ORDER BY store_id) AS "storeIds"
     FROM discounts d WHERE business_id = $1 AND archived_at IS NULL ORDER BY lower(name)`,
    [authOf(res.locals).businessId],
  )
  res.json({ discounts: rows })
})

async function setShops(db: pg.PoolClient, businessId: number, discountId: number, storeIds: number[] | null) {
  await db.query('DELETE FROM discount_stores WHERE discount_id = $1', [discountId])
  // Only shops of this business: another one was never on the screen.
  await db.query(
    'INSERT INTO discount_stores (discount_id, store_id) SELECT $1, id FROM stores WHERE business_id = $2 AND ($3::int[] IS NULL OR id = ANY($3))',
    [discountId, businessId, storeIds],
  )
}

const values = (d: Discount) => [d.name, d.kind, d.value, d.restricted]

discountsRouter.post('/discounts', requireRight('settings'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const d = body.parse(req.body)
  const created = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO discounts (business_id, name, kind, value, restricted) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [businessId, ...values(d)],
    )
    await setShops(db, businessId, rows[0]!.id, d.storeIds ?? null)
    return rows[0]
  }).catch(conflict)
  res.status(201).json(created)
})

// Old tickets keep their own copy of the name and the amount.
discountsRouter.put('/discounts/:id', requireRight('settings'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const id = idOf(req.params)
  const d = body.parse(req.body)
  const saved = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE discounts SET name = $3, kind = $4, value = $5, restricted = $6
       WHERE id = $1 AND business_id = $2 AND archived_at IS NULL RETURNING ${COLUMNS}`,
      [id, businessId, ...values(d)],
    )
    if (!rows[0]) throw notFound()
    if (d.storeIds) await setShops(db, businessId, id, d.storeIds)
    return rows[0]
  }).catch(conflict)
  res.json(saved)
})

discountsRouter.delete('/discounts/:id', requireRight('settings'), async (req, res) => {
  const { rowCount } = await pool.query('UPDATE discounts SET archived_at = now() WHERE id = $1 AND business_id = $2 AND archived_at IS NULL', [
    idOf(req.params),
    authOf(res.locals).businessId,
  ])
  if (!rowCount) throw notFound()
  res.status(204).end()
})
