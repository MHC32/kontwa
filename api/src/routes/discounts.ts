import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { pool } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'

// The price cuts a till may give: chosen from a list, never typed, so a seller cannot invent one.
export const discountsRouter = Router()

const body = z
  .object({
    name: z.string().trim().min(1).max(40),
    kind: z.enum(['percent', 'amount']),
    value: z.number().int().positive().max(100_000_000), // hundredths of a percent, or cents
    restricted: z.boolean().default(false),
  })
  .refine((d) => d.kind === 'amount' || d.value < 10_000, { message: 'Below 100 %', path: ['value'] })
const COLUMNS = 'id, name, kind, value, restricted'
const conflict = wordConflict({ discounts_name_key: ['discount_exists', 'Une remise porte déjà ce nom'] })
const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id
const notFound = () => new HttpError(404, 'discount_not_found', 'Remise introuvable')

discountsRouter.get('/discounts', async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM discounts WHERE business_id = $1 AND archived_at IS NULL ORDER BY lower(name)`, [
    authOf(res.locals).businessId,
  ])
  res.json({ discounts: rows })
})

discountsRouter.post('/discounts', requireRole('manager'), async (req, res) => {
  const d = body.parse(req.body)
  const { rows } = await pool
    .query(`INSERT INTO discounts (business_id, name, kind, value, restricted) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`, [
      authOf(res.locals).businessId,
      d.name,
      d.kind,
      d.value,
      d.restricted,
    ])
    .catch(conflict)
  res.status(201).json(rows[0])
})

// Old tickets keep their own copy of the name and the amount.
discountsRouter.put('/discounts/:id', requireRole('manager'), async (req, res) => {
  const d = body.parse(req.body)
  const { rows } = await pool
    .query(
      `UPDATE discounts SET name = $3, kind = $4, value = $5, restricted = $6
       WHERE id = $1 AND business_id = $2 AND archived_at IS NULL RETURNING ${COLUMNS}`,
      [idOf(req.params), authOf(res.locals).businessId, d.name, d.kind, d.value, d.restricted],
    )
    .catch(conflict)
  if (!rows[0]) throw notFound()
  res.json(rows[0])
})

discountsRouter.delete('/discounts/:id', requireRole('manager'), async (req, res) => {
  const { rowCount } = await pool.query('UPDATE discounts SET archived_at = now() WHERE id = $1 AND business_id = $2 AND archived_at IS NULL', [
    idOf(req.params),
    authOf(res.locals).businessId,
  ])
  if (!rowCount) throw notFound()
  res.status(204).end()
})
