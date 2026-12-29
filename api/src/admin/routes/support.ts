import { type RequestHandler, Router } from 'express'
import { z } from 'zod'
import type { Auth } from '../../auth.js'
import { pool, withTransaction } from '../../db/pool.js'
import { HttpError } from '../../http.js'
import { ALL_RIGHTS } from '../../rights.js'
import { audit } from '../audit.js'
import { reasonSchema, requireTeam, requireTeamRight, teamOf } from '../auth.js'
import { can } from '../rights.js'

// The support view: a member of the team sees a business as its owner does, for one hour at most, and changes nothing.
// Each visit is written in the journal and shown to the owner (GET /support-accesses on the shop's side).

export const ACCESS_MINUTES = 60
const id = z.coerce.number().int().positive()

export const supportRouter = Router()

const ACCESS = `a.id, a.business_id AS "businessId", a.reason, a.opened_at AS "openedAt", a.expires_at AS "expiresAt", a.closed_at AS "closedAt"`

/** Opens a visit, or gives back the one this member already has open on this business. */
supportRouter.post('/businesses/:id/support', requireTeamRight('support.open'), async (req, res) => {
  const me = teamOf(res.locals)
  const { reason } = z.object({ reason: reasonSchema }).parse(req.body)
  const businessId = id.parse(req.params.id)
  const access = await withTransaction(async (db) => {
    const { rows: business } = await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE', [businessId]) // one visit at a time per business
    if (!business[0]) throw new HttpError(404, 'business_not_found', 'Ce commerce n’existe pas')
    const { rows: open } = await db.query(
      `SELECT ${ACCESS} FROM support_accesses a WHERE a.business_id = $1 AND a.member_id = $2 AND a.closed_at IS NULL AND a.expires_at > now()`,
      [businessId, me.memberId],
    )
    if (open[0]) return open[0]
    const { rows } = await db.query(
      `INSERT INTO support_accesses AS a (business_id, member_id, reason, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 minute')
       RETURNING ${ACCESS}`,
      [businessId, me.memberId, reason, ACCESS_MINUTES],
    )
    await audit(db, me, { type: 'support', action: 'support.opened', summary: 'A ouvert la vue support', businessId, reason })
    return rows[0]
  })
  res.status(201).json(access)
})

/** Closed by the one who opened it. An hour after opening it closes on its own, without anyone having to. */
supportRouter.post('/support/:accessId/close', requireTeamRight('support.open'), async (req, res) => {
  const me = teamOf(res.locals)
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ businessId: number; minutes: number }>(
      `UPDATE support_accesses SET closed_at = now() WHERE id = $1 AND member_id = $2 AND closed_at IS NULL AND expires_at > now()
       RETURNING business_id AS "businessId", greatest(1, ceil(extract(epoch FROM now() - opened_at) / 60))::int AS minutes`,
      [id.parse(req.params.accessId), me.memberId],
    )
    if (!rows[0]) throw new HttpError(409, 'access_closed', 'Cet accès est déjà fermé')
    const { businessId, minutes } = rows[0]
    await audit(db, me, { type: 'support', action: 'support.closed', summary: `A fermé la vue support (au bout de ${minutes} min)`, businessId })
  })
  res.status(204).end()
})

// What the support view may read: the screens of the owner's back-office, nothing that exports or writes.
// ponytail: customers are left out (their names and phones are not needed to help a shop); add them if support asks.
const READABLE = [
  /^\/me$/,
  /^\/stores$/,
  /^\/reports\/(summary|sales|employees)$/,
  /^\/store\/tickets$/,
  /^\/tickets\/\d+$/,
  /^\/store\/products$/,
  /^\/store\/products\/\d+$/,
  /^\/store\/families\/\d+$/,
  /^\/categories$/,
  /^\/modifiers$/,
  /^\/employees$/,
  /^\/employees\/\d+$/,
  /^\/devices$/,
  /^\/settings\/(receipt|rights|shifts|cards|points|card-rule)$/,
  /^\/store\/payment-methods$/,
  /^\/taxes$/,
  /^\/discounts$/,
  /^\/store\/shifts$/,
  /^\/shifts\/\d+$/,
  /^\/stock\/(movements|counts|transfers|value)$/,
  /^\/restaurant$/,
]

/** Keys that could ever carry a secret. Not one of the screens above sends one; this is the second lock if one ever does. */
const SECRET = /pin|password|secret|token|hash/i
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).flatMap(([key, v]) => (SECRET.test(key) ? [] : [[key, scrub(v)]])))
  }
  return value
}

/** The visit must be open, the member's, and their role must still allow it: checked at each request. */
const openVisit: RequestHandler = async (req, res, next) => {
  const me = teamOf(res.locals)
  if (!can(me.role, 'support.open')) throw new HttpError(403, 'forbidden', 'Votre rôle ne permet pas cette action')
  if (req.method !== 'GET') throw new HttpError(403, 'support_read_only', 'La vue support est en lecture seule')
  if (!READABLE.some((path) => path.test(req.path))) throw new HttpError(404, 'not_in_support_view', 'Cet écran n’est pas dans la vue support')
  const named = req.headers['x-store-id']
  const { rows } = await pool.query<{ businessId: number; ownerId: number; storeId: number | null }>(
    `SELECT a.business_id AS "businessId",
            (SELECT e.id FROM employees e WHERE e.business_id = a.business_id AND e.role = 'owner' ORDER BY e.id LIMIT 1) AS "ownerId",
            (SELECT s.id FROM stores s WHERE s.business_id = a.business_id AND ($3::int IS NULL OR s.id = $3) ORDER BY s.id LIMIT 1) AS "storeId"
     FROM support_accesses a WHERE a.id = $1 AND a.member_id = $2 AND a.closed_at IS NULL AND a.expires_at > now()`,
    [id.parse(req.params.accessId), me.memberId, named === undefined ? null : id.parse(named)],
  )
  const visit = rows[0]
  if (!visit) throw new HttpError(403, 'support_access_closed', 'Cet accès support est fermé : ouvrez-en un autre, avec un motif')
  // The shop's routes trust auth.storeId: a shop of another business is never let through.
  if (!visit.storeId) throw new HttpError(403, 'store_forbidden', 'Ce magasin n’est pas à ce commerce')
  res.locals.auth = {
    employeeId: visit.ownerId,
    businessId: visit.businessId,
    storeId: visit.storeId,
    role: 'owner',
    rights: ALL_RIGHTS,
    deviceId: null,
  } satisfies Auth
  const json = res.json.bind(res)
  res.json = (body) => json(scrub(body))
  next()
}

/**
 * The shop's own GET routes, behind an open visit: the support sees exactly what the owner sees, through the same queries,
 * without a shop token ever being made.
 */
export function supportView(shopRouters: RequestHandler[]): Router {
  const view = Router()
  view.use('/support/:accessId/view', requireTeam, openVisit, ...shopRouters, () => {
    throw new HttpError(404, 'not_found', 'Cette adresse n’existe pas')
  })
  return view
}
