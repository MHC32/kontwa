import { type RequestHandler, Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { settleOpen } from '../payments/mobile.js'
import { createMonCash, MonCashRefused, MonCashUnreachable } from '../payments/moncash.js'
import { sealSecret } from '../payments/moncash-account.js'

// Réglages → Mon compte MonCash. The owner only, and never in the team's support view (not in its READABLE list).
// The secret goes in once and never comes out: not in clear, not sealed, only its last 3 characters.
export const moncashRouter = Router()

/** Signed in to the back-office: an owner PIN typed on a till must not be enough to send the money elsewhere. */
const officeOnly: RequestHandler = (_req, res, next) => {
  if (authOf(res.locals).deviceId !== null)
    throw new HttpError(403, 'office_only', 'Les clés MonCash se règlent dans le back-office, pas à la caisse')
  next()
}

const accountBody = z.object({
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().trim().min(1).max(500),
  mode: z.enum(['sandbox', 'live']),
})

type State = { connected: false } | { connected: true; mode: 'sandbox' | 'live'; secretEnd: string; verifiedAt: Date; connectedBy: string }

async function stateOf(businessId: number): Promise<State> {
  const { rows } = await pool.query(
    `SELECT a.mode, a.secret_end AS "secretEnd", a.verified_at AS "verifiedAt", e.full_name AS "connectedBy"
     FROM moncash_accounts a JOIN employees e ON e.id = a.connected_by WHERE a.business_id = $1`,
    [businessId],
  )
  return rows[0] ? { connected: true, ...rows[0] } : { connected: false }
}

moncashRouter.get('/settings/moncash', requireRole('owner'), officeOnly, async (_req, res) => {
  res.json(await stateOf(authOf(res.locals).businessId))
})

/** "Vérifier et enregistrer", also to change the keys: MonCash must give a token for them, or nothing is saved. */
moncashRouter.put('/settings/moncash', requireRole('owner'), officeOnly, async (req, res) => {
  const { businessId, employeeId } = authOf(res.locals)
  const { clientId, clientSecret, mode } = accountBody.parse(req.body)
  const moncash = createMonCash({ baseUrl: config.moncash.urls[mode], clientId, clientSecret, timeoutMs: config.moncash.timeoutMs })
  try {
    await moncash.verify() // outside any transaction: a slow MonCash holds no lock
  } catch (error) {
    if (error instanceof MonCashRefused)
      throw new HttpError(422, 'moncash_refused', 'MonCash a refusé ces clés. Vérifiez-les dans votre espace marchand.')
    if (error instanceof MonCashUnreachable)
      throw new HttpError(502, 'moncash_unreachable', 'MonCash ne répond pas. Réessayez dans un moment : rien n’a changé.')
    throw error
  }
  await settleOpen(businessId) // the old keys' last look at their open requests
  await withTransaction(async (db) => {
    await db.query(
      `INSERT INTO moncash_accounts (business_id, client_id, secret_sealed, secret_end, mode, connected_by) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (business_id) DO UPDATE SET client_id = $2, secret_sealed = $3, secret_end = $4, mode = $5, connected_by = $6, verified_at = now()`,
      [businessId, clientId, sealSecret(businessId, clientSecret), clientSecret.slice(-3), mode, employeeId],
    )
    // The MonCash button in every shop of the business, for shops made before it existed. A method of the owner's already
    // named "MonCash" is left alone (old tickets point to it): the button then takes another name.
    await db.query(
      `INSERT INTO payment_methods (store_id, name, kind)
       SELECT s.id, CASE WHEN EXISTS (SELECT 1 FROM payment_methods m WHERE m.store_id = s.id AND lower(m.name) = 'moncash')
                    THEN 'MonCash direct' ELSE 'MonCash' END, 'mobile'
       FROM stores s
       WHERE s.business_id = $1 AND NOT EXISTS (SELECT 1 FROM payment_methods m WHERE m.store_id = s.id AND m.kind = 'mobile')
       ON CONFLICT DO NOTHING`,
      [businessId],
    )
  })
  res.json(await stateOf(businessId))
})

/** "Couper MonCash": the keys are erased, the button leaves the tills, the sales already paid stay as they are. */
moncashRouter.delete('/settings/moncash', requireRole('owner'), officeOnly, async (_req, res) => {
  const { businessId } = authOf(res.locals)
  await settleOpen(businessId)
  await pool.query('DELETE FROM moncash_accounts WHERE business_id = $1', [businessId])
  res.status(204).end()
})
