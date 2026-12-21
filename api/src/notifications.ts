import { Router } from 'express'
import type pg from 'pg'
import { authOf, type Role } from './auth.js'
import { pool } from './db/pool.js'
import { PUSH_CHANNEL } from './push.js'

type Kind = 'low_stock' | 'device' | 'refund'

/** The roles that see what is meant for `role` and above. */
const SEEN_BY: Record<Role, Role[]> = { seller: ['seller'], manager: ['seller', 'manager'], owner: ['seller', 'manager', 'owner'] }

const htg = new Intl.NumberFormat('fr-HT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 7500 → "75,00 HTG", with the narrow spaces of fr-HT made plain for every screen. */
export const formatHtg = (cents: number) => `${htg.format(cents / 100).replace(/\u202f/g, '\u00a0')}\u00a0HTG`

/** Written in the same transaction as what it tells: a sale that rolls back says nothing. */
export async function notify(db: pg.PoolClient | pg.Pool, n: { storeId: number; kind: Kind; text: string; minRole: Role }) {
  await db.query(
    `WITH n AS (INSERT INTO notifications (store_id, kind, text, min_role) VALUES ($1, $2, $3, $4) RETURNING id)
     SELECT pg_notify('${PUSH_CHANNEL}', id::text) FROM n`,
    [n.storeId, n.kind, n.text.slice(0, 200), n.minRole],
  )
}

export const notificationsRouter = Router()

const VISIBLE = 'n.store_id = $1 AND n.min_role = ANY($2)'
const SEEN = '(SELECT coalesce(max(seen_id), 0) FROM notifications_seen WHERE employee_id = $3 AND store_id = $1)'

// Asked every 30 s by each open screen: one indexed count, nothing more.
notificationsRouter.get('/notifications/count', async (_req, res) => {
  const { storeId, employeeId, role } = authOf(res.locals)
  const { rows } = await pool.query<{ unread: number }>(
    `SELECT count(*)::int AS unread FROM notifications n
     WHERE ${VISIBLE} AND n.id > ${SEEN}`,
    [storeId, SEEN_BY[role], employeeId],
  )
  res.json(rows[0])
})

notificationsRouter.get('/notifications', async (_req, res) => {
  const { storeId, employeeId, role } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT n.id, n.kind, n.text, n.created_at AS "createdAt", n.id > ${SEEN} AS unread
     FROM notifications n WHERE ${VISIBLE} ORDER BY n.id DESC LIMIT 30`,
    [storeId, SEEN_BY[role], employeeId],
  )
  res.json({ notifications: rows })
})

// Everything shown so far is read. Never goes back: an older id sent late changes nothing.
notificationsRouter.post('/notifications/seen', async (_req, res) => {
  const { storeId, employeeId, role } = authOf(res.locals)
  await pool.query(
    `INSERT INTO notifications_seen (employee_id, store_id, seen_id)
     SELECT $3, $1, coalesce(max(n.id), 0) FROM notifications n WHERE ${VISIBLE}
     ON CONFLICT (employee_id, store_id) DO UPDATE SET seen_id = greatest(notifications_seen.seen_id, EXCLUDED.seen_id)`,
    [storeId, SEEN_BY[role], employeeId],
  )
  res.status(204).end()
})
