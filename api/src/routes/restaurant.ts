import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRight } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'

// Rooms, tables and stations of a restaurant, and the screen of its kitchen.
export const restaurantRouter = Router()

const idOf = (params: unknown) => z.object({ id: z.coerce.number().int().positive() }).parse(params).id
const conflict = wordConflict({
  dining_tables_name_key: ['table_exists', 'Une table porte déjà ce nom'],
  stations_name_key: ['station_exists', 'Un poste porte déjà ce nom'],
})
const notFound = (what: string) => new HttpError(404, 'not_found', `${what} introuvable`)

// Also read by the till: which tables there are. Who sits at them is in /open-tickets.
restaurantRouter.get('/restaurant', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT s.restaurant AS enabled,
            (SELECT coalesce(json_agg(json_build_object('id', t.id, 'room', t.room, 'name', t.name) ORDER BY t.id), '[]') FROM dining_tables t WHERE t.store_id = s.id) AS tables,
            (SELECT coalesce(json_agg(json_build_object('id', k.id, 'name', k.name, 'categoryIds',
                      ARRAY(SELECT category_id FROM station_categories WHERE station_id = k.id ORDER BY category_id)) ORDER BY k.id), '[]')
             FROM stations k WHERE k.store_id = s.id) AS stations
     FROM stores s WHERE s.id = $1`,
    [storeId],
  )
  res.json(rows[0])
})

// Switched off, nothing is lost: tables and stations are there when it is switched on again.
restaurantRouter.put('/restaurant', requireRight('settings'), async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body)
  await pool.query('UPDATE stores SET restaurant = $2 WHERE id = $1', [authOf(res.locals).storeId, enabled])
  res.json({ enabled })
})

const room = z.string().trim().min(1).max(30)
const tableName = z.string().trim().min(1).max(40)

// A whole room at once: nobody types "Table 1" to "Table 12" one by one.
restaurantRouter.post('/restaurant/tables', requireRight('settings'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const tables = z.object({ room, names: z.array(tableName).min(1).max(60) }).parse(req.body)
  await pool
    .query('INSERT INTO dining_tables (store_id, room, name) SELECT $1, $2, name FROM unnest($3::text[]) WITH ORDINALITY n (name, at) ORDER BY at', [
      storeId,
      tables.room,
      tables.names,
    ])
    .catch(conflict)
  res.status(201).json({ created: tables.names.length })
})

restaurantRouter.put('/restaurant/tables/:id', requireRight('settings'), async (req, res) => {
  const table = z.object({ room, name: tableName }).parse(req.body)
  const { rowCount } = await pool
    .query('UPDATE dining_tables SET room = $3, name = $4 WHERE id = $1 AND store_id = $2', [
      idOf(req.params),
      authOf(res.locals).storeId,
      table.room,
      table.name,
    ])
    .catch(conflict)
  if (!rowCount) throw notFound('Table')
  res.status(204).end()
})

// An order still open on it keeps its name, and goes on without a table.
restaurantRouter.delete('/restaurant/tables/:id', requireRight('settings'), async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM dining_tables WHERE id = $1 AND store_id = $2', [idOf(req.params), authOf(res.locals).storeId])
  if (!rowCount) throw notFound('Table')
  res.status(204).end()
})

const stationBody = z.object({ name: z.string().trim().min(1).max(30), categoryIds: z.array(z.number().int().positive()).max(200) })

/** A category belongs to one station: given to this one, it leaves the other. */
async function giveCategories(db: pg.PoolClient, me: { storeId: number; businessId: number }, stationId: number, categoryIds: number[]) {
  await db.query('DELETE FROM station_categories WHERE station_id = $1', [stationId])
  await db.query(
    `INSERT INTO station_categories (store_id, category_id, station_id) SELECT $1, id, $2 FROM categories WHERE business_id = $3 AND id = ANY($4::int[])
     ON CONFLICT (store_id, category_id) DO UPDATE SET station_id = excluded.station_id`,
    [me.storeId, stationId, me.businessId, categoryIds],
  )
}

restaurantRouter.post('/restaurant/stations', requireRight('settings'), async (req, res) => {
  const me = authOf(res.locals)
  const { name, categoryIds } = stationBody.parse(req.body)
  const id = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>('INSERT INTO stations (store_id, name) VALUES ($1, $2) RETURNING id', [me.storeId, name])
    await giveCategories(db, me, rows[0]!.id, categoryIds)
    return rows[0]!.id
  }).catch(conflict)
  res.status(201).json({ id })
})

restaurantRouter.put('/restaurant/stations/:id', requireRight('settings'), async (req, res) => {
  const me = authOf(res.locals)
  const id = idOf(req.params)
  const { name, categoryIds } = stationBody.parse(req.body)
  await withTransaction(async (db) => {
    const { rowCount } = await db.query('UPDATE stations SET name = $3 WHERE id = $1 AND store_id = $2', [id, me.storeId, name])
    if (!rowCount) throw notFound('Poste')
    await giveCategories(db, me, id, categoryIds)
  }).catch(conflict)
  res.status(204).end()
})

restaurantRouter.delete('/restaurant/stations/:id', requireRight('settings'), async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM stations WHERE id = $1 AND store_id = $2', [idOf(req.params), authOf(res.locals).storeId])
  if (!rowCount) throw notFound('Poste')
  res.status(204).end()
})

// The slips to make, oldest first. `done`: the last ones finished, to take back one closed by mistake.
// The name is the order's own of now: a table that moved is called by where it sits.
restaurantRouter.get('/kitchen', async (req, res) => {
  const done = z.object({ done: z.literal('true').optional() }).parse(req.query).done === 'true'
  const { rows } = await pool.query(
    `SELECT k.id, k.station_id AS "stationId", st.name AS "stationName", coalesce(t.name, k.name) AS name, k.service, k.note, k.created_at AS "createdAt",
            k.done_at AS "doneAt", k.printed_at AS "printedAt", e.full_name AS "employeeName",
            (SELECT json_agg(json_build_object('id', l.id, 'name', l.name, 'options', l.options, 'note', l.note, 'quantity', l.quantity::float, 'done', l.done_at IS NOT NULL) ORDER BY l.id)
             FROM kitchen_lines l WHERE l.order_id = k.id) AS lines
     FROM kitchen_orders k JOIN stations st ON st.id = k.station_id JOIN employees e ON e.id = k.employee_id LEFT JOIN open_tickets t ON t.id = k.open_ticket_id
     WHERE k.store_id = $1 AND (k.done_at IS NOT NULL) = $2 AND k.created_at > now() - interval '1 day'
     ORDER BY CASE WHEN $2 THEN -extract(epoch FROM k.done_at) ELSE k.id END LIMIT $3`,
    [authOf(res.locals).storeId, done, done ? 20 : 100],
  )
  res.json({ orders: rows, now: new Date() }) // the tablet's own clock may be wrong: it counts the minutes from this one
})

restaurantRouter.post('/kitchen/lines/:id', async (req, res) => {
  const { done } = z.object({ done: z.boolean() }).parse(req.body)
  const { rowCount } = await pool.query(
    'UPDATE kitchen_lines l SET done_at = CASE WHEN $3 THEN now() END FROM kitchen_orders k WHERE l.id = $1 AND k.id = l.order_id AND k.store_id = $2',
    [idOf(req.params), authOf(res.locals).storeId, done],
  )
  if (!rowCount) throw notFound('Plat')
  res.status(204).end()
})

const orderChange = z.union([z.object({ done: z.boolean() }).strict(), z.object({ printed: z.literal(true) }).strict()])
restaurantRouter.post('/kitchen/orders/:id', async (req, res) => {
  const change = orderChange.parse(req.body)
  const { rowCount } = await pool.query(
    `UPDATE kitchen_orders SET done_at = CASE WHEN $3::boolean IS NULL THEN done_at WHEN $3 THEN now() END,
            printed_at = CASE WHEN $3::boolean IS NULL THEN coalesce(printed_at, now()) ELSE printed_at END WHERE id = $1 AND store_id = $2`,
    [idOf(req.params), authOf(res.locals).storeId, 'done' in change ? change.done : null],
  )
  if (!rowCount) throw notFound('Bon')
  res.status(204).end()
})
