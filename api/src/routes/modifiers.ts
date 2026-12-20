import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'

// Extras and choices: "Suppléments pizza" with cheese and ham, "Cuisson" with rare and well done.
export const modifiersRouter = Router()

const option = z.object({
  id: z.number().int().positive().optional(), // absent: a new one
  name: z.string().trim().min(1).max(40),
  priceCents: z.number().int().nonnegative().max(100_000_000),
})
const body = z.object({
  name: z.string().trim().min(1).max(40),
  required: z.boolean(),
  multiple: z.boolean(),
  options: z
    .array(option)
    .min(1)
    .max(50)
    .refine((list) => new Set(list.map((o) => o.name.toLowerCase())).size === list.length, 'Duplicate option')
    .refine((list) => new Set(list.flatMap((o) => o.id ?? [])).size === list.filter((o) => o.id).length, 'Duplicate id'),
})
const conflict = wordConflict({ modifier_groups_name_key: ['modifier_exists', 'Des suppléments portent déjà ce nom'] })
const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id
const notFound = () => new HttpError(404, 'modifier_not_found', 'Suppléments introuvables')

// Any role: the till asks these questions.
modifiersRouter.get('/modifiers', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, g.required, g.multiple,
            (SELECT count(*)::int FROM product_modifiers m JOIN products p ON p.id = m.product_id WHERE m.group_id = g.id AND p.archived_at IS NULL) AS "itemCount",
            (SELECT coalesce(json_agg(json_build_object('id', o.id, 'name', o.name, 'priceCents', o.price_cents) ORDER BY o.position), '[]')
             FROM modifier_options o WHERE o.group_id = g.id) AS options
     FROM modifier_groups g WHERE g.business_id = $1 ORDER BY lower(g.name)`,
    [authOf(res.locals).businessId],
  )
  res.json({ modifiers: rows })
})

type Option = z.infer<typeof option>

/** Keeps the options that stay (their id is in the baskets being filled right now), removes the others. */
async function writeOptions(db: pg.PoolClient, groupId: number, options: Option[]) {
  const kept = options.flatMap((o) => o.id ?? [])
  await db.query('DELETE FROM modifier_options WHERE group_id = $1 AND NOT id = ANY($2::int[])', [groupId, kept])
  for (const [position, o] of options.entries()) {
    if (o.id === undefined) {
      await db.query('INSERT INTO modifier_options (group_id, name, price_cents, position) VALUES ($1, $2, $3, $4)', [
        groupId,
        o.name,
        o.priceCents,
        position,
      ])
      continue
    }
    const { rowCount } = await db.query('UPDATE modifier_options SET name = $3, price_cents = $4, position = $5 WHERE id = $1 AND group_id = $2', [
      o.id,
      groupId,
      o.name,
      o.priceCents,
      position,
    ])
    if (!rowCount) throw new HttpError(409, 'option_gone', `« ${o.name} » vient d’être supprimé : rouvrez la fiche`)
  }
}

modifiersRouter.post('/modifiers', requireRole('manager'), async (req, res) => {
  const { name, required, multiple, options } = body.parse(req.body)
  const id = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>(
      'INSERT INTO modifier_groups (business_id, name, required, multiple) VALUES ($1, $2, $3, $4) RETURNING id',
      [authOf(res.locals).businessId, name, required, multiple],
    )
    await writeOptions(db, rows[0]!.id, options)
    return rows[0]!.id
  }).catch(conflict)
  res.status(201).json({ id })
})

modifiersRouter.put('/modifiers/:id', requireRole('manager'), async (req, res) => {
  const id = idOf(req.params)
  const { name, required, multiple, options } = body.parse(req.body)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query('UPDATE modifier_groups SET name = $3, required = $4, multiple = $5 WHERE id = $1 AND business_id = $2', [
      id,
      authOf(res.locals).businessId,
      name,
      required,
      multiple,
    ])
    if (!rowCount) throw notFound()
    await writeOptions(db, id, options)
  }).catch(conflict)
  res.json({ id })
})

// The receipts keep their own copy of what was chosen.
modifiersRouter.delete('/modifiers/:id', requireRole('manager'), async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM modifier_groups WHERE id = $1 AND business_id = $2', [
    idOf(req.params),
    authOf(res.locals).businessId,
  ])
  if (!rowCount) throw notFound()
  res.status(204).end()
})
