import { type RequestHandler, Router } from 'express'
import type pg from 'pg'
import { authOf, requireRole } from './auth.js'
import { pool } from './db/pool.js'
import { HttpError } from './http.js'
import { DAY_MS, dayMs, TIMEZONE } from './period.js'

// What a business pays Kontwa: one price per shop, by the month or the week. The rules, in one place:
// - the 7-day trial starts with the first sale (a trigger, 0042), with neither card nor payment;
// - `paidUntil` is the due date: the business is up to date on that day, late from the next one;
// - 7 days of grace, then the back-office is read-only. The till goes on selling, always.
// ponytail: one due date per business, paid for all its shops at once, as the console shows it. Per shop if owners ask.

export type Plan = 'month' | 'week'
export const PRICE_CENTS: Record<Plan, number> = { month: 100_000, week: 25_000 } // per shop
export const PERIODS: Record<Plan, readonly number[]> = { month: [1, 3, 6, 12], week: [1, 2, 4] }
export const TRIAL_DAYS = 7
export const GRACE_DAYS = 7
/** Twelve months paid at once give thirteen. */
export const monthsGiven = (months: number) => (months === 12 ? 13 : months)

export type Subscription = { plan: Plan; trialStartedOn: string | null; paidUntil: string | null; suspended: boolean; stores: number }
export type Status =
  | { state: 'trial'; trialDay: number; trialEndsOn: string | null; dueOn: string | null; readOnly: false }
  | { state: 'active'; dueOn: string; readOnly: false }
  | { state: 'late'; dueOn: string; lateDays: number; graceEndsOn: string; readOnly: false }
  | { state: 'suspended'; cause: 'unpaid' | 'team'; dueOn: string | null; readOnly: true }

// Calendar days as 'YYYY-MM-DD', computed at midnight UTC so that no clock change ever moves them.
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const addDays = (from: string, days: number) => day(dayMs(from) + days * DAY_MS)
export const daysBetween = (later: string, earlier: string) => Math.round((dayMs(later) - dayMs(earlier)) / DAY_MS)
/** Without overflowing into the next month: 31 January + 1 month = 28 (or 29) February. */
export function addMonths(from: string, months: number): string {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return day(Date.UTC(y, m - 1 + months, Math.min(d, last)))
}
export const todayInHaiti = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(now)

/** The state of a subscription on a given day. Everything else (lists, counters, the read-only lock) asks this. */
/** Never paid: the last day of the trial is the due date, so the 7 days of grace apply to it too. */
const dueOf = (sub: Pick<Subscription, 'paidUntil' | 'trialStartedOn'>) =>
  sub.paidUntil ?? (sub.trialStartedOn ? addDays(sub.trialStartedOn, TRIAL_DAYS - 1) : null)

export function statusOf(sub: Subscription, today: string): Status {
  const dueOn = dueOf(sub)
  if (sub.suspended) return { state: 'suspended', cause: 'team', dueOn, readOnly: true }
  if (!dueOn) return { state: 'trial', trialDay: 0, trialEndsOn: null, dueOn: null, readOnly: false }
  if (!sub.paidUntil && sub.trialStartedOn && today <= dueOn) {
    return { state: 'trial', trialDay: daysBetween(today, sub.trialStartedOn) + 1, trialEndsOn: dueOn, dueOn, readOnly: false }
  }
  const late = daysBetween(today, dueOn)
  if (late <= 0) return { state: 'active', dueOn, readOnly: false }
  if (late <= GRACE_DAYS) return { state: 'late', dueOn, lateDays: late, graceEndsOn: addDays(dueOn, GRACE_DAYS), readOnly: false }
  return { state: 'suspended', cause: 'unpaid', dueOn, readOnly: true }
}

/**
 * The due date after paying `periods` on `paidOn`. Paid on time or within the grace, the new period follows the old one:
 * nothing is lost, nothing is given. Paid after the grace, or never paid before, it starts on the day of the payment.
 * Read from the dates only, not from a suspension by the team, so that time already paid for is never lost.
 */
export function nextPaidUntil(sub: Pick<Subscription, 'paidUntil' | 'trialStartedOn'>, plan: Plan, periods: number, paidOn: string): string {
  const from = periodStart(sub, paidOn)
  return plan === 'week' ? addDays(from, 7 * periods) : addMonths(from, monthsGiven(periods))
}

/** Decided by Hantz (29/12/2026): within the grace, from the old due date (the end of the trial included); once suspended, from the payment. */
export function periodStart(sub: Pick<Subscription, 'paidUntil' | 'trialStartedOn'>, paidOn: string): string {
  const due = dueOf(sub)
  return due && daysBetween(paidOn, due) <= GRACE_DAYS ? due : paidOn
}

/** What the business owes for these periods, every shop counted. */
export const expectedCents = (plan: Plan, periods: number, stores: number) => PRICE_CENTS[plan] * stores * periods

const SUBSCRIPTION = `b.plan, b.trial_started_on::text AS "trialStartedOn", b.paid_until::text AS "paidUntil",
  b.suspended_at IS NOT NULL AS suspended, (SELECT count(*)::int FROM stores s WHERE s.business_id = b.id) AS stores`

/** `lock`: inside a transaction that is about to change it, so two payments typed at once both count. */
export async function subscriptionOf(db: pg.PoolClient | pg.Pool, businessId: number, lock = false): Promise<Subscription | null> {
  const { rows } = await db.query<Subscription>(`SELECT ${SUBSCRIPTION} FROM businesses b WHERE b.id = $1 ${lock ? 'FOR UPDATE OF b' : ''}`, [
    businessId,
  ])
  return rows[0] ?? null
}
export const subscriptionsSql = SUBSCRIPTION

// What the back-office may still change when it is read-only: what protects the shop, never what runs it.
const STILL_ALLOWED: [method: string, path: RegExp][] = [
  ['PUT', /^\/devices\/\d+$/], // block a lost phone
  ['POST', /^\/devices$/], // install a till in place of a broken one: the shop must go on selling
  ['PUT', /^\/employees\/\d+\/active$/], // shut out someone who left
  ['POST', /^\/notifications\/seen$/],
  ['PUT', /^\/push-tokens$/],
  ['POST', /^\/push-tokens\/forget$/],
]
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * The one place where an unpaid subscription has an effect. After the grace, the back-office reads but no longer writes.
 * A till (a PIN typed on an installed device, in the app or on the web) is never stopped: sales, payments, drawers, kitchen.
 */
export const requireWritable: RequestHandler = async (req, res, next) => {
  const me = authOf(res.locals)
  if (SAFE_METHODS.has(req.method) || me.deviceId !== null || STILL_ALLOWED.some(([m, p]) => m === req.method && p.test(req.path))) return next()
  const sub = await subscriptionOf(pool, me.businessId)
  const status = sub && statusOf(sub, todayInHaiti())
  if (status?.readOnly) {
    throw new HttpError(
      402,
      'subscription_read_only',
      status.cause === 'team'
        ? 'Ce commerce est suspendu par Kontwa : le back-office est en lecture seule. La caisse continue de vendre.'
        : 'L’abonnement Kontwa n’est pas payé : le back-office est en lecture seule. La caisse continue de vendre. Payez pour tout retrouver.',
    )
  }
  next()
}

export const subscriptionRouter = Router()

/** The owner's side: what they pay, until when, and what happens next. */
subscriptionRouter.get('/subscription', requireRole('owner'), async (_req, res) => {
  const sub = (await subscriptionOf(pool, authOf(res.locals).businessId))!
  res.json({ ...statusOf(sub, todayInHaiti()), plan: sub.plan, stores: sub.stores, priceCents: PRICE_CENTS[sub.plan] * sub.stores })
})
