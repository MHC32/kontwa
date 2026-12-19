import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { config } from '../config.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { phoneSchema } from '../phone.js'
import { createMonCash, MonCashUnreachable } from './moncash.js'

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

/** Applies the provider answer once. The same answer twice is fine; a different one is refused. */
async function decide(providerRef: string, status: Decision, amountCents: number, transactionId: string | null = null): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE payment_intents SET status = $2, decided_at = now(), transaction_id = $4
     WHERE provider_ref = $1 AND status = 'pending' AND amount_cents = $3`,
    [providerRef, status, amountCents, transactionId],
  )
  if (rowCount) return
  const { rows } = await pool.query<{ status: string; amount_cents: number }>(
    'SELECT status, amount_cents FROM payment_intents WHERE provider_ref = $1',
    [providerRef],
  )
  const intent = rows[0]
  if (!intent) throw new HttpError(404, 'not_found', 'Paiement inconnu')
  if (intent.amount_cents !== amountCents) throw new HttpError(409, 'amount_mismatch', 'Montant différent de la demande')
  if (intent.status !== status) throw new HttpError(409, 'already_decided', `Paiement déjà ${intent.status}`)
}

let client: ReturnType<typeof createMonCash> | undefined
const moncash = () => {
  if (config.moncash) client ??= createMonCash(config.moncash)
  return config.moncash && client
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

type Intent = { id: number; methodId: number; amountCents: number; status: string; providerRef: string; provider: 'simulator' | 'moncash' }
const INTENT = `i.id, i.method_id AS "methodId", i.amount_cents AS "amountCents", i.status, i.provider_ref AS "providerRef", i.provider`

async function readIntent(storeId: number, id: number): Promise<Intent> {
  const { rows } = await pool.query<Intent>(`SELECT ${INTENT} FROM payment_intents i WHERE id = $1 AND store_id = $2`, [id, storeId])
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Paiement introuvable')
  return rows[0]
}

/**
 * MonCash calls nobody back here: each time the till asks, we ask MonCash. It only ever says "paid" or "not yet", never
 * "refused", so a request is never closed on our side: someone who confirms late still has their money counted.
 */
async function refresh(intent: Intent): Promise<void> {
  const provider = moncash()
  if (intent.status !== 'pending' || intent.provider !== 'moncash' || !provider) return
  try {
    const answer = await provider.check(intent.providerRef)
    if (answer.state === 'paid') await decide(intent.providerRef, 'accepted', answer.amountCents, answer.transactionId)
  } catch (error) {
    if (!(error instanceof MonCashUnreachable)) throw error
    console.error(error.message) // still pending: the till asks again in a moment
  }
}

/** Simulated provider: answers a few seconds later, like a customer confirming on their phone. */
function simulate({ providerRef, amountCents }: Intent) {
  if (config.fakeMobileDelayMs <= 0) return
  // ponytail: calls decide() in-process; a real provider would POST a signed body to /provider/mobile/callback.
  const status: Decision = amountCents > FAKE_LIMIT_CENTS ? 'declined' : 'accepted'
  setTimeout(() => decide(providerRef, status, amountCents).catch(console.error), config.fakeMobileDelayMs).unref()
}

// Behind requireAuth: the till asks for a payment, then polls its status.
export const intentsRouter = Router()

intentsRouter.post('/payment-intents', async (req, res) => {
  const { employeeId, storeId } = authOf(res.locals)
  const { methodId, amountCents, clientId, phone } = intentBody.parse(req.body)
  const method = await pool.query(`SELECT 1 FROM payment_methods WHERE id = $1 AND store_id = $2 AND kind = 'mobile' AND active`, [methodId, storeId])
  if (!method.rowCount) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement mobile introuvable')
  const provider = moncash()
  if (provider) {
    if (!phone?.startsWith('+509')) throw new HttpError(422, 'phone_required', 'Tapez le numéro MonCash du client')
    // ponytail: the documentation only shows whole gourdes; accept cents once the sandbox has returned an exact amount.
    if (amountCents % 100) throw new HttpError(422, 'whole_amount_only', 'MonCash ne prend que des gourdes entières')
  }

  // MonCash only documents references made of digits.
  const reference = provider ? `${Date.now()}${randomInt(10_000).toString().padStart(4, '0')}` : `SIM-${randomBytes(8).toString('hex')}`
  const inserted = await pool.query<{ id: number }>(
    `INSERT INTO payment_intents (store_id, method_id, employee_id, amount_cents, provider_ref, provider, client_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (store_id, client_id) DO NOTHING RETURNING id`,
    [storeId, methodId, employeeId, amountCents, reference, provider ? 'moncash' : 'simulator', clientId ?? null],
  )
  const fresh = inserted.rows[0]
  const id = fresh?.id ?? (await pool.query('SELECT id FROM payment_intents WHERE store_id = $1 AND client_id = $2', [storeId, clientId])).rows[0].id
  const intent = await readIntent(storeId, id)
  if (intent.methodId !== methodId || intent.amountCents !== amountCents) {
    throw new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
  }
  if (intent.provider === 'moncash' && intent.status === 'pending' && provider && phone) {
    // Also when the till repeats itself: the first try may have died before reaching MonCash, which refuses a known reference.
    const asked = await provider.ask({ reference: intent.providerRef, phone, amountCents })
    if (!asked) await decide(intent.providerRef, 'declined', amountCents)
  } else if (fresh) simulate(intent)
  res.status(fresh ? 201 : 200).json(await readIntent(storeId, id))
})

// Money received that paid no ticket: the customer confirmed after the seller gave up, or the till lost the answer.
intentsRouter.get('/payment-intents/unused', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { methodId } = z.object({ methodId: z.coerce.number().int().positive() }).parse(req.query)
  const TODAY = `i.store_id = $1 AND i.method_id = $2 AND i.created_at > now() - interval '1 day'`
  // ponytail: the ten latest; a job that settles every pending request when a shop has more than that in a day.
  const { rows: waiting } = await pool.query<Intent>(
    `SELECT ${INTENT} FROM payment_intents i WHERE ${TODAY} AND i.status = 'pending' AND i.provider = 'moncash' ORDER BY i.id DESC LIMIT 10`,
    [storeId, methodId],
  )
  await Promise.all(waiting.map(refresh))
  const { rows } = await pool.query(
    `SELECT ${INTENT}, i.created_at AS "createdAt" FROM payment_intents i
     WHERE ${TODAY} AND i.status = 'accepted' AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.intent_id = i.id) ORDER BY i.id DESC`,
    [storeId, methodId],
  )
  res.json({ intents: rows })
})

intentsRouter.get('/payment-intents/:id', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  await refresh(await readIntent(storeId, id))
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
