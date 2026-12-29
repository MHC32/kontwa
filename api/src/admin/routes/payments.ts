import { Router } from 'express'
import { z } from 'zod'
import { pool, withTransaction } from '../../db/pool.js'
import { HttpError, wordConflict } from '../../http.js'
import { addDays, expectedCents, nextPaidUntil, PERIODS, type Plan, statusOf, subscriptionOf, todayInHaiti } from '../../subscription.js'
import { audit } from '../audit.js'
import { requireTeamRight, teamOf } from '../auth.js'

export const paymentsRouter = Router()

export const METHOD_LABELS = { moncash: 'MonCash', natcash: 'NatCash', transfer: 'virement', cash: 'espèces' } as const
/** 200000 cents → "2 000 HTG", as the console writes it. */
export const htg = (cents: number) => `${new Intl.NumberFormat('fr-FR').format(cents / 100).replace(/\u202f/g, ' ')} HTG`

const id = z.coerce.number().int().positive()
const dayInput = z.iso.date()
const period = z
  .object({ plan: z.enum(['month', 'week']), periods: z.coerce.number().int() })
  .refine((p) => PERIODS[p.plan].includes(p.periods), { message: 'Au mois : 1, 3, 6 ou 12. À la semaine : 1, 2 ou 4', path: ['periods'] })
const conflict = wordConflict({ subscription_payments_reference_key: ['reference_taken', 'Cette référence est déjà enregistrée pour ce commerce'] })

async function businessOr404(businessId: number, lock = false, db: Parameters<typeof subscriptionOf>[0] = pool) {
  const sub = await subscriptionOf(db, businessId, lock)
  if (!sub) throw new HttpError(404, 'business_not_found', 'Ce commerce n’existe pas')
  return sub
}

/** What the receipt on the screen shows before saving: the amount to ask for and the new due date. */
paymentsRouter.get('/businesses/:id/payments/preview', requireTeamRight('payments.record'), async (req, res) => {
  const { plan, periods } = period.parse(req.query)
  const receivedOn = dayInput.default(todayInHaiti()).parse(req.query.receivedOn)
  const sub = await businessOr404(id.parse(req.params.id))
  res.json({
    stores: sub.stores,
    expectedCents: expectedCents(plan, periods, sub.stores),
    paidUntilBefore: sub.paidUntil,
    paidUntilAfter: nextPaidUntil(sub, plan, periods, receivedOn),
  })
})

const paymentBody = z
  .object({
    method: z.enum(['moncash', 'natcash', 'transfer', 'cash']),
    amountCents: z.number().int().positive(),
    receivedOn: dayInput,
    reference: z.string().trim().min(1, 'La référence est obligatoire : c’est elle qui prouve le paiement').max(80),
  })
  .and(period)

/**
 * The shop paid outside Kontwa (MonCash, NatCash, a transfer, cash): the team writes down what it received, the due date moves.
 * The amount must be the expected one: a different sum is a mistake in the period or in the amount, never a credit.
 */
paymentsRouter.post('/businesses/:id/payments', requireTeamRight('payments.record'), async (req, res) => {
  const me = teamOf(res.locals)
  const body = paymentBody.parse(req.body)
  const businessId = id.parse(req.params.id)
  const today = todayInHaiti()
  if (body.receivedOn > today) throw new HttpError(400, 'future_payment', 'Un paiement ne peut pas être reçu dans le futur')
  if (body.receivedOn < addDays(today, -366)) throw new HttpError(400, 'old_payment', 'Ce paiement date de plus d’un an')

  const answer = await withTransaction(async (db) => {
    const sub = await businessOr404(businessId, true, db)
    const expected = expectedCents(body.plan as Plan, body.periods, sub.stores)
    if (body.amountCents !== expected) {
      throw new HttpError(422, 'amount_mismatch', `Attendu : ${htg(expected)}. Corrigez le montant ou la période.`)
    }
    const paidUntil = nextPaidUntil(sub, body.plan, body.periods, body.receivedOn)
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO subscription_payments (business_id, kind, plan, periods, stores, amount_cents, method, reference, received_on,
                                          paid_until_before, paid_until_after, recorded_by)
       VALUES ($1, 'payment', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        businessId,
        body.plan,
        body.periods,
        sub.stores,
        expected,
        body.method,
        body.reference,
        body.receivedOn,
        sub.paidUntil,
        paidUntil,
        me.memberId,
      ],
    )
    await db.query('UPDATE businesses SET plan = $2, paid_until = $3 WHERE id = $1', [businessId, body.plan, paidUntil])
    await audit(db, me, {
      type: 'payment',
      action: 'payment.recorded',
      summary: `A enregistré ${htg(expected)}, ${METHOD_LABELS[body.method]}`,
      businessId,
      reason: `Réf. ${body.reference}`,
    })
    return { id: rows[0]!.id, paidUntil, status: statusOf({ ...sub, plan: body.plan, paidUntil }, today) }
  }).catch(conflict)
  res.status(201).json(answer)
})
