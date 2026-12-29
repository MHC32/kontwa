import { type RequestHandler, Router } from 'express'
import { z } from 'zod'
import { pool, withTransaction } from '../../db/pool.js'
import { HttpError } from '../../http.js'
import { notify } from '../../notifications.js'
import { audit } from '../audit.js'
import { reasonSchema, requireTeamRight, teamOf } from '../auth.js'

// The tills installed in the shops and the customers' phones linked to a card. Blocking cuts the device off Kontwa at its
// next request, nothing else: the other tills keep selling, and a till's sales not yet sent stay on it until it is unblocked.

export const devicesRouter = Router()

/** "Fritz D.": enough for the team to recognise a customer, no more. */
export const CUSTOMER_LABEL = `trim(split_part(c.full_name, ' ', 1) || ' ' || coalesce(left(nullif(split_part(c.full_name, ' ', 2), ''), 1) || '.', ''))`

const id = z.coerce.number().int().positive()
const reasonBody = z.object({ reason: reasonSchema })

devicesRouter.get('/devices', requireTeamRight('shops.read'), async (req, res) => {
  const { kind, blocked } = z.object({ kind: z.enum(['till', 'phone']).optional(), blocked: z.stringbool().optional() }).parse(req.query)
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT 'till' AS kind, d.id, d.name, b.id AS "businessId", b.name AS "businessName", s.name AS place, d.last_seen_at AS "lastSeenAt", NULL::timestamptz AS "linkedAt",
              d.blocked_at IS NOT NULL AS blocked, CASE WHEN d.blocked_at IS NOT NULL THEN d.blocked_reason END AS "blockedReason",
              d.blocked_by_team IS NOT NULL AS "blockedByKontwa"
       FROM devices d JOIN stores s ON s.id = d.store_id JOIN businesses b ON b.id = s.business_id
       UNION ALL
       -- ponytail: a phone has no "last seen" yet (NULL, never made up); the day it was linked is given apart.
       SELECT 'phone', p.id, 'Téléphone client', b.id, b.name, 'Client : ' || ${CUSTOMER_LABEL}, NULL, l.linked_at,
              p.blocked_at IS NOT NULL, CASE WHEN p.blocked_at IS NOT NULL THEN p.blocked_reason END, p.blocked_at IS NOT NULL
       FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id JOIN customer_phones p ON p.id = l.phone_id
       JOIN businesses b ON b.id = c.business_id
     ) x WHERE ($1::text IS NULL OR kind = $1) AND ($2::boolean IS NULL OR blocked = $2)
     ORDER BY "businessName", kind DESC, id`,
    [kind ?? null, blocked ?? null],
  )
  res.json({ devices: rows })
})

/** A till: the shop's managers are told, and the shop cannot unblock it on its own (routes/devices.ts). */
const tillAction =
  (block: boolean): RequestHandler =>
  async (req, res) => {
    const me = teamOf(res.locals)
    const { reason } = reasonBody.parse(req.body)
    await withTransaction(async (db) => {
      const { rows } = await db.query<{ name: string; storeId: number; businessId: number }>(
        `UPDATE devices d SET blocked_at = CASE WHEN $2 THEN coalesce(d.blocked_at, now()) END,
                            blocked_reason = CASE WHEN $2 THEN $3 END, blocked_by_team = CASE WHEN $2 THEN $4::int END
       FROM stores s WHERE d.id = $1 AND s.id = d.store_id AND (d.blocked_at IS NULL) = $2
       RETURNING d.name, d.store_id AS "storeId", s.business_id AS "businessId"`,
        [id.parse(req.params.id), block, reason, me.memberId],
      )
      const till = rows[0]
      if (!till)
        throw new HttpError(409, 'device_unchanged', block ? 'Cet appareil est déjà bloqué, ou n’existe pas' : 'Cet appareil n’est pas bloqué')
      const verb = block ? 'bloqué' : 'débloqué'
      await notify(db, { storeId: till.storeId, kind: 'device', text: `Kontwa a ${verb} la caisse ${till.name} : ${reason}`, minRole: 'manager' })
      await audit(db, me, {
        type: 'device',
        action: block ? 'till.blocked' : 'till.unblocked',
        summary: `A ${verb} ${till.name}`,
        businessId: till.businessId,
        reason,
      })
    })
    res.status(204).end()
  }
devicesRouter.post('/devices/tills/:id/block', requireTeamRight('devices.block'), tillAction(true))
devicesRouter.post('/devices/tills/:id/unblock', requireTeamRight('devices.block'), tillAction(false))

/** A customer's phone: it can no longer pay nor show the points. The card and the points stay the customer's. */
const phoneAction =
  (block: boolean): RequestHandler =>
  async (req, res) => {
    const me = teamOf(res.locals)
    const { reason } = reasonBody.parse(req.body)
    await withTransaction(async (db) => {
      const { rows } = await db.query<{ businessId: number | null }>(
        `UPDATE customer_phones p SET blocked_at = CASE WHEN $2 THEN now() END, blocked_reason = CASE WHEN $2 THEN $3 END,
                                    blocked_by = CASE WHEN $2 THEN $4::int END
       WHERE p.id = $1 AND (p.blocked_at IS NULL) = $2
       RETURNING (SELECT min(c.business_id) FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id WHERE l.phone_id = p.id)
         AS "businessId"`,
        [id.parse(req.params.id), block, reason, me.memberId],
      )
      if (!rows[0])
        throw new HttpError(409, 'device_unchanged', block ? 'Ce téléphone est déjà bloqué, ou n’existe pas' : 'Ce téléphone n’est pas bloqué')
      const verb = block ? 'bloqué' : 'débloqué'
      // Every shop that knows this customer is told, as for a till.
      const { rows: shops } = await db.query<{ storeId: number; customer: string }>(
        `SELECT s.id AS "storeId", ${CUSTOMER_LABEL} AS customer FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id
         JOIN stores s ON s.business_id = c.business_id WHERE l.phone_id = $1`,
        [id.parse(req.params.id)],
      )
      for (const shop of shops) {
        await notify(db, {
          storeId: shop.storeId,
          kind: 'device',
          text: `Kontwa a ${verb} le téléphone de ${shop.customer} : ${reason}`,
          minRole: 'manager',
        })
      }
      await audit(db, me, {
        type: 'device',
        action: block ? 'phone.blocked' : 'phone.unblocked',
        summary: `A ${verb} un téléphone client`,
        businessId: rows[0].businessId,
        reason,
      })
    })
    res.status(204).end()
  }
devicesRouter.post('/devices/phones/:id/block', requireTeamRight('devices.block'), phoneAction(true))
devicesRouter.post('/devices/phones/:id/unblock', requireTeamRight('devices.block'), phoneAction(false))
