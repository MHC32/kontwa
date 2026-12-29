import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../../db/pool.js'
import { HttpError } from '../../http.js'
import { TIMEZONE } from '../../period.js'
import { supportVisits } from '../../routes/support-accesses.js'
import { addDays, PRICE_CENTS, type Status, type Subscription, statusOf, subscriptionsSql, todayInHaiti } from '../../subscription.js'
import { fold } from '../audit.js'
import { requireTeamRight, teamOf } from '../auth.js'
import { can } from '../rights.js'
import { CUSTOMER_LABEL } from './devices.js'
import { expireRequests } from './requests.js'

export const businessesRouter = Router()
businessesRouter.use(['/businesses', '/summary'], requireTeamRight('shops.read'))

const id = z.coerce.number().int().positive()

// Net sales of the calendar month in Haiti, refunds taken off, as the shop's own reports count them.
const MONTH_START = `date_trunc('month', now() AT TIME ZONE '${TIMEZONE}') AT TIME ZONE '${TIMEZONE}'`
const NET = `sum(CASE WHEN t.kind = 'sale' THEN t.total_cents ELSE -t.total_cents END)`

type Row = Subscription & {
  id: number
  name: string
  place: string | null
  ownerName: string | null
  ownerPhone: string | null
  ownerEmail: string | null
  tills: number
  monthSalesCents: number
  lastActivityAt: string | null
}

/** One line per business. ponytail: every business in one query, status worked out here; a page and SQL filters past a few thousand. */
async function allBusinesses(): Promise<(Row & { status: Status })[]> {
  const { rows } = await pool.query<Row>(
    `SELECT b.id, b.name, ${subscriptionsSql},
            (SELECT s.address FROM stores s WHERE s.business_id = b.id ORDER BY s.id LIMIT 1) AS place,
            o.full_name AS "ownerName", o.phone AS "ownerPhone", o.email AS "ownerEmail",
            (SELECT count(*)::int FROM devices d JOIN stores s ON s.id = d.store_id WHERE s.business_id = b.id) AS tills,
            coalesce((SELECT ${NET} FROM tickets t JOIN stores s ON s.id = t.store_id
                      WHERE s.business_id = b.id AND t.status = 'completed' AND t.created_at >= ${MONTH_START}), 0)::float AS "monthSalesCents",
            greatest((SELECT max(t.created_at) FROM tickets t JOIN stores s ON s.id = t.store_id WHERE s.business_id = b.id),
                     (SELECT max(d.last_seen_at) FROM devices d JOIN stores s ON s.id = d.store_id WHERE s.business_id = b.id)) AS "lastActivityAt"
     FROM businesses b
     LEFT JOIN LATERAL (SELECT full_name, phone, email FROM employees e WHERE e.business_id = b.id AND e.role = 'owner' ORDER BY e.id LIMIT 1) o ON true
     ORDER BY b.name, b.id`,
  )
  const today = todayInHaiti()
  return rows.map((row) => ({ ...row, status: statusOf(row, today) }))
}

const STATES = ['active', 'trial', 'late', 'suspended'] as const

/** The list, searched without accents on name, place, owner and phone, filtered by state, with the count of each state. */
businessesRouter.get('/businesses', async (req, res) => {
  const { q, state } = z.object({ q: z.string().max(100).default(''), state: z.enum(STATES).optional() }).parse(req.query)
  const all = await allBusinesses()
  const counts = Object.fromEntries([['all', all.length], ...STATES.map((s) => [s, all.filter((b) => b.status.state === s).length])])
  const words = fold(q)
  const digits = q.replace(/\D/g, '')
  const found = all.filter(
    (b) =>
      (!state || b.status.state === state) &&
      (fold([b.name, b.place, b.ownerName].join(' ')).includes(words) || (digits.length >= 4 && (b.ownerPhone ?? '').includes(digits))),
  )
  res.json({ counts, stores: all.reduce((n, b) => n + b.stores, 0), businesses: found })
})

/** The home screen: the four counters, what falls due this week, and what Kontwa received this month. */
businessesRouter.get('/summary', async (_req, res) => {
  const me = teamOf(res.locals)
  await expireRequests(pool)
  const all = await allBusinesses()
  const today = todayInHaiti()
  const week = addDays(today, 6)
  const soon = (s: Status) => s.state === 'late' || (s.dueOn !== null && s.dueOn >= today && s.dueOn <= week)
  const { rows } = await pool.query<{ revenueCents: number; payments: number; pending: number }>(
    `SELECT coalesce(sum(CASE kind WHEN 'payment' THEN amount_cents WHEN 'refund' THEN -amount_cents ELSE 0 END), 0)::float AS "revenueCents",
            count(*) FILTER (WHERE kind = 'payment')::int AS payments,
            (SELECT count(*)::int FROM team_requests WHERE state = 'pending' AND requested_by <> $1) AS pending
     FROM subscription_payments WHERE received_on >= date_trunc('month', $2::date)`,
    [me.memberId, today],
  )
  res.json({
    counts: Object.fromEntries(STATES.map((s) => [s, all.filter((b) => b.status.state === s).length])),
    dueSoon: all
      .filter((b) => soon(b.status))
      .sort((a, b) => (a.status.dueOn ?? '').localeCompare(b.status.dueOn ?? ''))
      .map((b) => ({
        id: b.id,
        name: b.name,
        place: b.place,
        stores: b.stores,
        plan: b.plan,
        amountCents: PRICE_CENTS[b.plan] * b.stores,
        status: b.status,
      })),
    month: { revenueCents: rows[0]!.revenueCents, payments: rows[0]!.payments },
    // Only a founder decides on a request; the others have nothing waiting for them.
    pendingRequests: can(me.role, 'grave.request') ? rows[0]!.pending : 0,
  })
})

/** A business's card: shops, people (accounts only, never a PIN), devices, subscription, payments, support visits. */
businessesRouter.get('/businesses/:id', async (req, res) => {
  const businessId = id.parse(req.params.id)
  await expireRequests(pool)
  const business = (await allBusinesses()).find((b) => b.id === businessId) // ponytail: the list's query, for one line
  if (!business) throw new HttpError(404, 'business_not_found', 'Ce commerce n’existe pas')
  const [stores, employees, tills, phones, payments, requests, extra, visits] = await Promise.all([
    pool.query(
      `SELECT s.id, s.name, s.address, (SELECT count(*)::int FROM devices d WHERE d.store_id = s.id) AS tills,
              coalesce((SELECT ${NET} FROM tickets t WHERE t.store_id = s.id AND t.status = 'completed' AND t.created_at >= ${MONTH_START}), 0)::float
                AS "monthSalesCents"
       FROM stores s WHERE s.business_id = $1 ORDER BY s.id`,
      [businessId],
    ),
    pool.query(
      `SELECT id, full_name AS "fullName", role, status FROM employees WHERE business_id = $1
       ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, id`,
      [businessId],
    ),
    pool.query(
      `SELECT d.id, d.name, s.name AS "storeName", d.last_seen_at AS "lastSeenAt", d.blocked_at IS NOT NULL AS blocked,
              CASE WHEN d.blocked_at IS NOT NULL THEN d.blocked_reason END AS "blockedReason"
       FROM devices d JOIN stores s ON s.id = d.store_id WHERE s.business_id = $1 ORDER BY d.id`,
      [businessId],
    ),
    pool.query(
      `SELECT p.id, ${CUSTOMER_LABEL} AS customer, l.linked_at AS "linkedAt", p.blocked_at IS NOT NULL AS blocked,
              CASE WHEN p.blocked_at IS NOT NULL THEN p.blocked_reason END AS "blockedReason"
       FROM customer_phone_links l JOIN customers c ON c.id = l.customer_id JOIN customer_phones p ON p.id = l.phone_id
       WHERE c.business_id = $1 ORDER BY l.linked_at DESC`,
      [businessId],
    ),
    pool.query(
      `SELECT p.id, p.kind, p.plan, p.periods, p.stores, p.amount_cents AS "amountCents", p.method, p.reference, p.received_on::text AS "receivedOn",
              p.paid_until_after::text AS "paidUntilAfter", p.refund_of AS "refundOf", m.full_name AS "recordedBy", p.recorded_at AS "recordedAt"
       FROM subscription_payments p JOIN team_members m ON m.id = p.recorded_by WHERE p.business_id = $1 ORDER BY p.received_on DESC, p.id DESC`,
      [businessId],
    ),
    pool.query(`SELECT id, kind, state, reason, requested_at AS "requestedAt" FROM team_requests WHERE business_id = $1 AND state = 'pending'`, [
      businessId,
    ]),
    pool.query<{ suspendedReason: string | null }>('SELECT suspended_reason AS "suspendedReason" FROM businesses WHERE id = $1', [businessId]),
    supportVisits(businessId), // the same list the owner sees
  ])
  res.json({
    ...business,
    subscription: {
      ...business.status,
      plan: business.plan,
      priceCents: PRICE_CENTS[business.plan],
      suspendedReason: extra.rows[0]!.suspendedReason,
    },
    stores: stores.rows,
    employees: employees.rows,
    devices: { tills: tills.rows, phones: phones.rows },
    payments: payments.rows,
    pendingRequests: requests.rows,
    supportAccesses: visits,
  })
})
