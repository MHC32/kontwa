import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { authOf } from '../auth.js'
import { config } from '../config.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'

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
async function decide(providerRef: string, status: Decision, amountCents: number): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE payment_intents SET status = $2, decided_at = now()
     WHERE provider_ref = $1 AND status = 'pending' AND amount_cents = $3`,
    [providerRef, status, amountCents],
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

const intentBody = z.object({ methodId: z.number().int().positive(), amountCents: z.number().int().positive() })
const callbackBody = z.object({
  providerRef: z.string().min(1).max(100),
  status: z.enum(['accepted', 'declined']),
  amountCents: z.number().int().positive(),
  signature: z.string().max(200),
})

const toJson = (i: { id: number; method_id: number; amount_cents: number; status: string; provider_ref: string }) => ({
  id: i.id,
  methodId: i.method_id,
  amountCents: i.amount_cents,
  status: i.status,
  providerRef: i.provider_ref,
})

// Behind requireAuth: the till asks for a payment, then polls its status.
export const intentsRouter = Router()

intentsRouter.post('/payment-intents', async (req, res) => {
  const { employeeId, storeId } = authOf(res.locals)
  const { methodId, amountCents } = intentBody.parse(req.body)
  const method = await pool.query(`SELECT 1 FROM payment_methods WHERE id = $1 AND store_id = $2 AND kind = 'mobile' AND active`, [methodId, storeId])
  if (!method.rowCount) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement mobile introuvable')

  const { rows } = await pool.query(
    `INSERT INTO payment_intents (store_id, method_id, employee_id, amount_cents, provider_ref)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, method_id, amount_cents, status, provider_ref`,
    [storeId, methodId, employeeId, amountCents, `SIM-${randomBytes(8).toString('hex')}`],
  )
  const intent = rows[0]!
  if (config.fakeMobileDelayMs > 0) {
    // Simulated provider: answers a few seconds later, like a customer confirming on their phone.
    // ponytail: calls decide() in-process; a real provider would POST a signed body to /provider/mobile/callback.
    const status: Decision = amountCents > FAKE_LIMIT_CENTS ? 'declined' : 'accepted'
    setTimeout(() => decide(intent.provider_ref, status, amountCents).catch(console.error), config.fakeMobileDelayMs).unref()
  }
  res.status(201).json(toJson(intent))
})

intentsRouter.get('/payment-intents/:id', async (req, res) => {
  const { storeId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  const { rows } = await pool.query(
    'SELECT id, method_id, amount_cents, status, provider_ref FROM payment_intents WHERE id = $1 AND store_id = $2',
    [id, storeId],
  )
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Paiement introuvable')
  res.json(toJson(rows[0]))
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
