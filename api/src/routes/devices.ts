import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf, hashToken, requireRight, requireRole } from '../auth.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { notify } from '../notifications.js'
import { MY_STORES } from './stores.js'

export const devicesRouter = Router()

const name = z.string().trim().min(1).max(40)
const id = z.coerce.number().int().positive()

/** Installs a till. Its token is given once, here; the device keeps it and shows it with every PIN. */
devicesRouter.post('/devices', requireRight('settings'), async (req, res) => {
  const me = authOf(res.locals)
  const body = z.object({ storeId: id, name }).parse(req.body)
  const token = randomBytes(32).toString('base64url')
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO devices (store_id, name, token_hash, installed_by) SELECT s.id, $5, $6, $2 FROM stores s WHERE s.id = $4 AND ${MY_STORES} RETURNING id`,
    [me.businessId, me.employeeId, me.role, body.storeId, body.name, hashToken(token)],
  )
  if (!rows[0]) throw new HttpError(403, 'store_forbidden', 'Vous ne travaillez pas dans ce magasin')
  // A till nobody expected is the first sign of a lost manager password.
  await notify(pool, { storeId: body.storeId, kind: 'device', text: `Nouvelle caisse installée : ${body.name}`, minRole: 'manager' })
  res.status(201).json({ id: rows[0].id, token })
})

devicesRouter.get('/devices', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id, d.name, d.created_at AS "createdAt", d.last_seen_at AS "lastSeenAt", d.blocked_at IS NOT NULL AS blocked, e.full_name AS "installedBy"
     FROM devices d JOIN employees e ON e.id = d.installed_by WHERE d.store_id = $1 ORDER BY d.blocked_at IS NOT NULL, d.id`,
    [authOf(res.locals).storeId],
  )
  res.json({ devices: rows })
})

// Blocking works at the very next request, even in the middle of a shift (see requireAuth).
devicesRouter.put('/devices/:id', requireRight('settings'), async (req, res) => {
  const body = z.object({ name, blocked: z.boolean() }).parse(req.body)
  const deviceId = id.parse(req.params.id)
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query<{ kontwa: boolean }>(
    'SELECT blocked_by_team IS NOT NULL AS kontwa FROM devices WHERE id = $1 AND store_id = $2',
    [deviceId, storeId],
  )
  if (!rows[0]) throw new HttpError(404, 'device_not_found', 'Appareil introuvable')
  // Blocked by the Kontwa team (a stolen phone, a fraud): only the team lifts it, after checking.
  if (rows[0].kontwa && !body.blocked)
    throw new HttpError(403, 'blocked_by_kontwa', 'Kontwa a bloqué cet appareil : contactez Kontwa pour le débloquer')
  await pool.query('UPDATE devices SET name = $3, blocked_at = CASE WHEN $4 THEN coalesce(blocked_at, now()) END WHERE id = $1 AND store_id = $2', [
    deviceId,
    storeId,
    body.name,
    body.blocked,
  ])
  res.status(204).end()
})
