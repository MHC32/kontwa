import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { config } from '../config.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { phoneSchema } from '../phone.js'
import { MonCashRefused, MonCashUnreachable } from './moncash.js'
import { moncashOf } from './moncash-account.js'

type Decision = 'accepted' | 'declined'

// Demo rule of the simulated provider: above this amount the wallet "refuses" (like a real daily limit).
const FAKE_LIMIT_CENTS = 7_500_000 // 75 000 HTG

/** What the provider signs. express.json has already parsed the body, so the signature covers fixed fields, not raw bytes. */
export const signDecision = (providerRef: string, status: string, amountCents: number) =>
  createHmac('sha256', config.mobileWebhookSecret).update(`${providerRef}:${status}:${amountCents}`).digest('hex')

function validSignature(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(given, 'hex')
  // Constant-time compare, so the response time leaks nothing about how many characters matched.
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Applies the provider answer once. The same answer twice is fine; a different one is refused. Money that arrives after
 * the till gave up (`cancelled`) is still counted, unless `late` is false: the simulator then stays quiet.
 */
async function decide(providerRef: string, status: Decision, amountCents: number, transactionId: string | null = null, late = true): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE payment_intents SET status = $2, decided_at = now(), transaction_id = $4
     WHERE provider_ref = $1 AND amount_cents = $3 AND (status = 'pending' OR (status = 'cancelled' AND $2 = 'accepted' AND $5))`,
    [providerRef, status, amountCents, transactionId, late],
  )
  if (rowCount) return
  const { rows } = await pool.query<{ status: string; amount_cents: number }>(
    'SELECT status, amount_cents FROM payment_intents WHERE provider_ref = $1',
    [providerRef],
  )
  const intent = rows[0]
  if (!intent) throw new HttpError(404, 'not_found', 'Paiement inconnu')
  if (intent.amount_cents !== amountCents) throw new HttpError(409, 'amount_mismatch', 'Montant différent de la demande')
  if (intent.status === 'cancelled') return // a refusal after the till gave up changes nothing
  if (intent.status !== status) throw new HttpError(409, 'already_decided', `Paiement déjà ${intent.status}`)
}

const intentBody = z.object({
  methodId: z.number().int().positive(),
  amountCents: z.number().int().positive(),
  clientId: z.uuid().optional(), // one per request: sent twice, the customer is asked once
  phone: phoneSchema.optional(), // the customer's, when the provider calls it
})
const callbackBody = z.object({
  providerRef: z.string().min(1).max(100),
  status: z.enum(['accepted', 'declined']),
  amountCents: z.number().int().positive(),
  signature: z.string().max(200),
})

/**
 * How long the till waits for the customer. MonCash's Merchant API documents no validity for a request: these 10 minutes
 * are Kontwa's own rule, taken from the other MonCash API (payment link and SMS code, 10 min). Check them in the sandbox.
 * The request is not closed when they are over: money confirmed later is still counted (see refresh).
 */
export const REQUEST_MINUTES = 10

type Intent = { id: number; methodId: number; amountCents: number; status: string; providerRef: string; provider: 'simulator' | 'moncash' }
// Fields are only ever added here: the Android till and the web till read this answer.
const INTENT = `i.id, i.method_id AS "methodId", i.amount_cents AS "amountCents", i.status, i.provider_ref AS "providerRef", i.provider,
  i.created_at + interval '${REQUEST_MINUTES} minutes' AS "expiresAt", i.transaction_id AS "transactionId"`

async function readIntent(storeId: number, id: number): Promise<Intent> {
  const { rows } = await pool.query<Intent>(`SELECT ${INTENT} FROM payment_intents i WHERE id = $1 AND store_id = $2`, [id, storeId])
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Paiement introuvable')
  return rows[0]
}

/**
 * MonCash calls nobody back here: each time the till asks, we ask MonCash. It only ever says "paid" or "not yet", never
 * "refused", so a request is never closed on our side: someone who confirms late, even after the till gave up, still has
 * their money counted. Only with the account the request was made with: after a change of keys, the new account has
 * never heard of it.
 */
async function refresh(businessId: number, id: number): Promise<void> {
  const { rows } = await pool.query<{ ref: string; client: string | null }>(
    `SELECT provider_ref AS ref, moncash_client AS client FROM payment_intents
     WHERE id = $1 AND provider = 'moncash' AND status IN ('pending', 'cancelled')`,
    [id],
  )
  const intent = rows[0]
  const moncash = intent && (await moncashOf(businessId))
  if (!intent || !moncash || moncash.clientId !== intent.client) return
  try {
    const answer = await moncash.client.check(intent.ref)
    if (answer.state === 'paid') await decide(intent.ref, 'accepted', answer.amountCents, answer.transactionId)
  } catch (error) {
    if (!(error instanceof MonCashUnreachable || error instanceof MonCashRefused)) throw error
    console.error(error.message) // still open: the till asks again in a moment
  }
}

/** A last look at the open MonCash requests of the day, e.g. before the owner changes or cuts the keys they need. */
export async function settleOpen(businessId: number, only: { storeId: number; methodId: number } | null = null): Promise<void> {
  // ponytail: the ten latest; a job that settles every open request when a shop has more than that in a day.
  const { rows } = await pool.query<{ id: number }>(
    `SELECT i.id FROM payment_intents i JOIN stores s ON s.id = i.store_id
     WHERE s.business_id = $1 AND ($2::int IS NULL OR (i.store_id = $2 AND i.method_id = $3))
       AND i.created_at > now() - interval '1 day' AND i.status IN ('pending', 'cancelled') AND i.provider = 'moncash'
     ORDER BY i.id DESC LIMIT 10`,
    [businessId, only?.storeId ?? null, only?.methodId ?? null],
  )
  // Best effort: one request MonCash answers strangely must not stop the owner from changing or cutting the keys.
  const results = await Promise.allSettled(rows.map((intent) => refresh(businessId, intent.id)))
  for (const result of results) if (result.status === 'rejected') console.error(`MonCash: a last check failed (${String(result.reason?.message)})`)
}

/** Simulated provider: answers a few seconds later, like a customer confirming on their phone. */
function simulate({ providerRef, amountCents }: Intent) {
  if (config.fakeMobileDelayMs <= 0) return
  // ponytail: calls decide() in-process; a real provider would POST a signed body to /provider/mobile/callback.
  const status: Decision = amountCents > FAKE_LIMIT_CENTS ? 'declined' : 'accepted'
  // Not `late`: a request the seller cancelled stays cancelled, or every cancel of the demo would be paid 3 s later.
  setTimeout(() => decide(providerRef, status, amountCents, null, false).catch(console.error), config.fakeMobileDelayMs).unref()
}

// Behind requireAuth: the till asks for a payment, then polls its status.
export const intentsRouter = Router()

intentsRouter.post('/payment-intents', async (req, res) => {
  const { employeeId, storeId, businessId } = authOf(res.locals)
  const { methodId, amountCents, clientId, phone } = intentBody.parse(req.body)
  const method = await pool.query(`SELECT 1 FROM payment_methods WHERE id = $1 AND store_id = $2 AND kind = 'mobile' AND active`, [methodId, storeId])
  if (!method.rowCount) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement mobile introuvable')
  // The money goes to the account of this business, and to no other: without one, there is no MonCash.
  const moncash = await moncashOf(businessId)
  if (!moncash && !config.mobileSimulator) {
    throw new HttpError(409, 'moncash_not_connected', 'MonCash n’est pas branché : le propriétaire le branche dans Réglages, Mon compte MonCash')
  }
  if (moncash) {
    if (!phone?.startsWith('+509')) throw new HttpError(422, 'phone_required', 'Tapez le numéro MonCash du client')
    // ponytail: the documentation only shows whole gourdes; accept cents once the sandbox has returned an exact amount.
    if (amountCents % 100) throw new HttpError(422, 'whole_amount_only', 'MonCash ne prend que des gourdes entières')
  }

  // MonCash only documents references made of digits.
  const reference = moncash ? `${Date.now()}${randomInt(10_000).toString().padStart(4, '0')}` : `SIM-${randomBytes(8).toString('hex')}`
  const inserted = await pool.query<{ id: number; asked: string | null }>(
    `INSERT INTO payment_intents (store_id, method_id, employee_id, amount_cents, provider_ref, provider, client_id, moncash_client)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (store_id, client_id) DO NOTHING RETURNING id, moncash_client AS asked`,
    [storeId, methodId, employeeId, amountCents, reference, moncash ? 'moncash' : 'simulator', clientId ?? null, moncash?.clientId ?? null],
  )
  const fresh = inserted.rows[0]
  const { id, asked } =
    fresh ??
    (await pool.query('SELECT id, moncash_client AS asked FROM payment_intents WHERE store_id = $1 AND client_id = $2', [storeId, clientId])).rows[0]
  const intent = await readIntent(storeId, id)
  if (intent.methodId !== methodId || intent.amountCents !== amountCents) {
    throw new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
  }
  if (intent.provider === 'moncash' && intent.status === 'pending' && moncash && moncash.clientId === asked && phone) {
    // Also when the till repeats itself: the first try may have died before reaching MonCash, which refuses a known reference.
    try {
      const taken = await moncash.client.ask({ reference: intent.providerRef, phone, amountCents })
      if (!taken) await decide(intent.providerRef, 'declined', amountCents)
    } catch (error) {
      if (!(error instanceof MonCashRefused)) throw error
      // No token, so this try never left. A repeated one may have reached MonCash before: it stays open, still checked.
      if (fresh) await decide(intent.providerRef, 'declined', amountCents)
      throw new HttpError(409, 'moncash_keys_refused', 'MonCash refuse les clés de ce commerce : le propriétaire doit les vérifier dans Réglages')
    }
  } else if (fresh) simulate(intent)
  res.status(fresh ? 201 : 200).json(await readIntent(storeId, id))
})

// Money received that paid no ticket: the customer confirmed after the seller gave up, or the till lost the answer.
intentsRouter.get('/payment-intents/unused', async (req, res) => {
  const { storeId, businessId } = authOf(res.locals)
  const { methodId } = z.object({ methodId: z.coerce.number().int().positive() }).parse(req.query)
  await settleOpen(businessId, { storeId, methodId })
  const { rows } = await pool.query(
    `SELECT ${INTENT}, i.created_at AS "createdAt" FROM payment_intents i
     WHERE i.store_id = $1 AND i.method_id = $2 AND i.created_at > now() - interval '1 day'
       AND i.status = 'accepted' AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.intent_id = i.id) ORDER BY i.id DESC`,
    [storeId, methodId],
  )
  res.json({ intents: rows })
})

intentsRouter.get('/payment-intents/:id', async (req, res) => {
  const { storeId, businessId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  await readIntent(storeId, id) // this shop's, or 404
  await refresh(businessId, id)
  res.json(await readIntent(storeId, id))
})

/**
 * The seller gives up waiting. Answers the request as it is after one last look: `accepted` when the customer paid in the
 * meantime (the till must then count it), `cancelled` otherwise. MonCash has no cancel: if the customer still confirms,
 * the money turns the request into accepted and the till offers it again (/payment-intents/unused).
 */
intentsRouter.post('/payment-intents/:id/cancel', async (req, res) => {
  const { storeId, businessId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  await readIntent(storeId, id)
  await refresh(businessId, id)
  await pool.query(`UPDATE payment_intents SET status = 'cancelled', cancelled_at = now() WHERE id = $1 AND store_id = $2 AND status = 'pending'`, [
    id,
    storeId,
  ])
  res.json(await readIntent(storeId, id))
})

// Public: the provider has no Kontwa account. Trust comes from the signature only.
export const providerRouter = Router()

providerRouter.post('/mobile/callback', async (req, res) => {
  const { providerRef, status, amountCents, signature } = callbackBody.parse(req.body)
  if (!validSignature(signDecision(providerRef, status, amountCents), signature)) {
    throw new HttpError(401, 'bad_signature', 'Signature invalide')
  }
  await decide(providerRef, status, amountCents)
  res.json({ ok: true })
})
