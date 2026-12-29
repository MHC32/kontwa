import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { pool, withTransaction } from '../../db/pool.js'
import { HttpError } from '../../http.js'
import { addMonths, periodStart, subscriptionOf, todayInHaiti } from '../../subscription.js'
import { audit } from '../audit.js'
import { reasonSchema, requireTeamRight, type TeamAuth, teamOf } from '../auth.js'
import { htg } from './payments.js'

// Suspend a business, offer months, give money back: a founder asks, the other one agrees, and only then it happens.
// The whole table is the founders': `grave.request` in rights.ts.

export const requestsRouter = Router()
requestsRouter.use(['/requests', '/businesses/:id/requests'], requireTeamRight('grave.request'))

const id = z.coerce.number().int().positive()
const ask = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('suspend'), reason: reasonSchema }),
  z.object({ kind: z.literal('gift_months'), months: z.number().int().min(1).max(12), reason: reasonSchema }),
  z.object({ kind: z.literal('refund'), paymentId: z.number().int().positive(), amountCents: z.number().int().positive(), reason: reasonSchema }),
])

type Request = { id: number; kind: 'suspend' | 'gift_months' | 'refund'; businessId: number; businessName: string; months: number | null }
type Refund = { paymentId: number | null; amountCents: number | null }

/** "Offrir 2 mois à Kenkay Fondasyon": the same words in the list, the journal and the toast. */
const describe = (r: Pick<Request, 'kind' | 'businessName' | 'months'> & Refund) =>
  r.kind === 'suspend'
    ? `Suspendre ${r.businessName}`
    : r.kind === 'gift_months'
      ? `Offrir ${r.months} mois à ${r.businessName}`
      : `Rembourser ${htg(r.amountCents!)} à ${r.businessName}`

const lowerFirst = (text: string) => text[0]!.toLowerCase() + text.slice(1)

/** What may still be given back from a payment of this business. Read under the business's lock when it matters. */
async function refundable(db: pg.PoolClient | pg.Pool, businessId: number, paymentId: number): Promise<number> {
  const { rows } = await db.query<{ left: number }>(
    `SELECT p.amount_cents - coalesce((SELECT sum(r.amount_cents) FROM subscription_payments r WHERE r.refund_of = p.id), 0)::int AS left
     FROM subscription_payments p WHERE p.id = $1 AND p.business_id = $2 AND p.kind = 'payment'`,
    [paymentId, businessId],
  )
  if (!rows[0]) throw new HttpError(404, 'payment_not_found', 'Ce paiement n’existe pas pour ce commerce')
  return rows[0].left
}

const LIST = `SELECT r.id, r.kind, r.business_id AS "businessId", b.name AS "businessName", r.months, r.payment_id AS "paymentId",
    r.amount_cents AS "amountCents", r.reason, r.state, r.requested_at AS "requestedAt", r.requested_by AS "requestedBy",
    q.full_name AS "requestedByName", r.decided_at AS "decidedAt", d.full_name AS "decidedByName"
  FROM team_requests r JOIN businesses b ON b.id = r.business_id JOIN team_members q ON q.id = r.requested_by
  LEFT JOIN team_members d ON d.id = r.decided_by`

/** Without the second founder, no grave action: a request nobody decided on within 7 days expires (Hantz, 29/12/2026). */
export const REQUEST_DAYS = 7

/**
 * Expires what is due, written in the journal under its author's name. ponytail: done when requests are read or decided,
 * not by a clock; a scheduled job if the journal must show it at the very hour.
 */
export async function expireRequests(db: pg.PoolClient | pg.Pool): Promise<void> {
  const { rows } = await db.query<Request & Refund & { reason: string; memberId: number; fullName: string; role: TeamAuth['role'] }>(
    `UPDATE team_requests r SET state = 'expired', decided_at = now()
     FROM businesses b, team_members m
     WHERE b.id = r.business_id AND m.id = r.requested_by AND r.state = 'pending' AND r.requested_at < now() - $1 * interval '1 day'
     RETURNING r.id, r.kind, r.business_id AS "businessId", b.name AS "businessName", r.months, r.payment_id AS "paymentId",
               r.amount_cents AS "amountCents", r.reason, m.id AS "memberId", m.full_name AS "fullName", m.role`,
    [REQUEST_DAYS],
  )
  for (const r of rows) {
    await audit(db, r, {
      type: 'team',
      action: 'request.expired',
      summary: `Demande expirée sans l’accord du second fondateur : ${lowerFirst(describe(r))}`,
      businessId: r.businessId,
      reason: r.reason,
    })
  }
}

requestsRouter.get('/requests', async (req, res) => {
  const { state } = z.object({ state: z.enum(['pending', 'approved', 'refused', 'cancelled', 'expired']).optional() }).parse(req.query)
  const me = teamOf(res.locals)
  await expireRequests(pool)
  const { rows } = await pool.query(`${LIST} WHERE $1::text IS NULL OR r.state = $1 ORDER BY r.id DESC LIMIT 100`, [state ?? null])
  res.json({ requests: rows.map((r) => ({ ...r, what: describe(r), mine: r.requestedBy === me.memberId })) })
})

requestsRouter.post('/businesses/:id/requests', async (req, res) => {
  const me = teamOf(res.locals)
  const body = ask.parse(req.body)
  const businessId = id.parse(req.params.id)
  const created = await withTransaction(async (db) => {
    const { rows } = await db.query<{ name: string; suspended: boolean }>(
      'SELECT name, suspended_at IS NOT NULL AS suspended FROM businesses WHERE id = $1 FOR UPDATE',
      [businessId],
    )
    if (!rows[0]) throw new HttpError(404, 'business_not_found', 'Ce commerce n’existe pas')
    if (body.kind === 'suspend' && rows[0].suspended) throw new HttpError(409, 'already_suspended', 'Ce commerce est déjà suspendu')
    if (body.kind === 'refund' && body.amountCents > (await refundable(db, businessId, body.paymentId))) {
      throw new HttpError(422, 'refund_too_large', 'On ne rembourse pas plus que ce qui a été payé')
    }
    const refund = body.kind === 'refund' ? body : { paymentId: null, amountCents: null }
    const months = body.kind === 'gift_months' ? body.months : null
    const { rows: made } = await db.query<{ id: number }>(
      `INSERT INTO team_requests (kind, business_id, months, payment_id, amount_cents, reason, requested_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [body.kind, businessId, months, refund.paymentId, refund.amountCents, body.reason, me.memberId],
    )
    const what = describe({ kind: body.kind, businessName: rows[0].name, months, ...refund })
    await audit(db, me, { type: 'team', action: 'request.created', summary: `A demandé : ${lowerFirst(what)}`, businessId, reason: body.reason })
    return { id: made[0]!.id, what }
  })
  res.status(201).json(created)
})

/**
 * The one UPDATE that decides: only a pending request, only someone else's. Two founders clicking at once cannot both win,
 * and the effect is applied in the same transaction, or not at all.
 */
async function decide(db: pg.PoolClient, me: TeamAuth, requestId: number, state: 'approved' | 'refused' | 'cancelled') {
  const mine = state === 'cancelled'
  await expireRequests(db)
  const { rows } = await db.query<Request & Refund & { reason: string }>(
    `UPDATE team_requests r SET state = $3, decided_by = CASE WHEN $4::boolean THEN NULL ELSE $2::int END, decided_at = now()
     FROM businesses b WHERE r.id = $1 AND b.id = r.business_id AND r.state = 'pending' AND (r.requested_by = $2) = $4::boolean
     RETURNING r.id, r.kind, r.business_id AS "businessId", b.name AS "businessName", r.months, r.payment_id AS "paymentId",
               r.amount_cents AS "amountCents", r.reason`,
    [requestId, me.memberId, state, mine],
  )
  const request = rows[0]
  if (!request) {
    const { rows: seen } = await db.query<{ state: string; requested_by: number }>('SELECT state, requested_by FROM team_requests WHERE id = $1', [
      requestId,
    ])
    if (!seen[0]) throw new HttpError(404, 'request_not_found', 'Cette demande n’existe pas')
    if (seen[0].state !== 'pending') throw new HttpError(409, 'request_decided', 'Cette demande a déjà été traitée')
    throw mine
      ? new HttpError(403, 'not_your_request', 'Seul son auteur peut annuler une demande')
      : new HttpError(403, 'own_request', 'On ne valide jamais sa propre demande : elle attend l’autre fondateur')
  }
  const verb = { approved: 'A approuvé', refused: 'A refusé', cancelled: 'A annulé sa demande' }[state]
  await audit(db, me, {
    type: 'team',
    action: `request.${state}`,
    summary: `${verb} : ${lowerFirst(describe(request))}`,
    businessId: request.businessId,
    reason: request.reason,
  })
  return request
}

/** What an agreed request does. Each effect writes its own line in the journal, under the name of the founder who agreed. */
async function apply(db: pg.PoolClient, me: TeamAuth, r: Request & Refund & { reason: string }): Promise<void> {
  const today = todayInHaiti()
  const sub = (await subscriptionOf(db, r.businessId, true))!
  if (r.kind === 'suspend') {
    await db.query('UPDATE businesses SET suspended_at = now(), suspended_reason = $2 WHERE id = $1 AND suspended_at IS NULL', [
      r.businessId,
      r.reason,
    ])
    await audit(db, me, {
      type: 'shop',
      action: 'business.suspended',
      summary: `A suspendu ${r.businessName}`,
      businessId: r.businessId,
      reason: r.reason,
    })
    return
  }
  if (r.kind === 'gift_months') {
    // Offered months are counted like paid ones, without the thirteenth month of a year paid at once.
    const paidUntil = addMonths(periodStart(sub, today), r.months!)
    await db.query(
      `INSERT INTO subscription_payments (business_id, kind, plan, periods, stores, amount_cents, received_on, paid_until_before, paid_until_after,
                                          recorded_by, request_id)
       VALUES ($1, 'gift', 'month', $2, $3, 0, $4, $5, $6, $7, $8)`,
      [r.businessId, r.months, sub.stores, today, sub.paidUntil, paidUntil, me.memberId, r.id],
    )
    await db.query('UPDATE businesses SET paid_until = $2 WHERE id = $1', [r.businessId, paidUntil])
    await audit(db, me, { type: 'payment', action: 'payment.gift', summary: `A offert ${r.months} mois`, businessId: r.businessId, reason: r.reason })
    return
  }
  // ponytail: a refund gives money back and leaves the due date as it is; the team offers or records months apart if needed.
  if (r.amountCents! > (await refundable(db, r.businessId, r.paymentId!))) {
    throw new HttpError(422, 'refund_too_large', 'On ne rembourse pas plus que ce qui a été payé')
  }
  await db.query(
    `INSERT INTO subscription_payments (business_id, kind, amount_cents, method, received_on, paid_until_before, paid_until_after,
                                        refund_of, recorded_by, request_id)
     SELECT business_id, 'refund', $2, method, $3, $4, $4, id, $5, $6 FROM subscription_payments WHERE id = $1`,
    [r.paymentId, r.amountCents, today, sub.paidUntil, me.memberId, r.id],
  )
  await audit(db, me, {
    type: 'payment',
    action: 'payment.refunded',
    summary: `A remboursé ${htg(r.amountCents!)}`,
    businessId: r.businessId,
    reason: r.reason,
  })
}

requestsRouter.post('/requests/:id/approve', async (req, res) => {
  const me = teamOf(res.locals)
  await withTransaction(async (db) => apply(db, me, await decide(db, me, id.parse(req.params.id), 'approved')))
  res.status(204).end()
})

requestsRouter.post('/requests/:id/refuse', async (req, res) => {
  await withTransaction((db) => decide(db, teamOf(res.locals), id.parse(req.params.id), 'refused'))
  res.status(204).end()
})

requestsRouter.post('/requests/:id/cancel', async (req, res) => {
  await withTransaction((db) => decide(db, teamOf(res.locals), id.parse(req.params.id), 'cancelled'))
  res.status(204).end()
})

/** Lifting a suspension gives the shop its back-office again: one founder, with a reason, is enough. */
requestsRouter.post('/businesses/:id/resume', requireTeamRight('grave.request'), async (req, res) => {
  const me = teamOf(res.locals)
  const { reason } = z.object({ reason: reasonSchema }).parse(req.body)
  const businessId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ name: string }>(
      'UPDATE businesses SET suspended_at = NULL, suspended_reason = NULL WHERE id = $1 AND suspended_at IS NOT NULL RETURNING name',
      [businessId],
    )
    if (!rows[0]) throw new HttpError(409, 'not_suspended', 'Ce commerce n’est pas suspendu par l’équipe')
    await audit(db, me, { type: 'shop', action: 'business.resumed', summary: `A levé la suspension de ${rows[0].name}`, businessId, reason })
  })
  res.status(204).end()
})
