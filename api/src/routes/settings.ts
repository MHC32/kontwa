import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRole } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { cardDesignSchema } from '../payments/store-card.js'

export const settingsRouter = Router()

const receiptBody = z.object({ footer: z.string().trim().max(200) })

settingsRouter.get('/settings/receipt', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query('SELECT receipt_footer AS footer FROM stores WHERE id = $1', [storeId])
  res.json(rows[0])
})

settingsRouter.put('/settings/receipt', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { footer } = receiptBody.parse(req.body)
  await pool.query('UPDATE stores SET receipt_footer = $1 WHERE id = $2', [footer, storeId])
  res.json({ footer })
})

const storeBody = z.object({ name: z.string().trim().min(1).max(40), address: z.string().trim().max(80) })

// Read through /me, which every screen already has.
settingsRouter.put('/settings/store', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { name, address } = storeBody.parse(req.body)
  await pool.query('UPDATE stores SET name = $1, address = $2 WHERE id = $3', [name, address, storeId])
  res.json({ name, address })
})

const CARD_RULES = 'card_design AS design, card_pin_from_cents AS "pinFromCents", card_pinless_max_cents AS "pinlessMaxCents"'
const limit = z.number().int().min(0).max(5_000_000)
const cardRulesBody = z.object({ design: cardDesignSchema, pinFromCents: limit, pinlessMaxCents: limit })

settingsRouter.get('/settings/cards', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${CARD_RULES} FROM businesses WHERE id = $1`, [authOf(res.locals).businessId])
  res.json(rows[0])
})

// The owner only: these limits also protect the customers from the staff.
settingsRouter.put('/settings/cards', requireRole('owner'), async (req, res) => {
  const { design, pinFromCents, pinlessMaxCents } = cardRulesBody.parse(req.body)
  const { rows } = await pool.query(
    `UPDATE businesses SET card_pin_from_cents = $2, card_pinless_max_cents = $3, card_design = $4 WHERE id = $1 RETURNING ${CARD_RULES}`,
    [authOf(res.locals).businessId, pinFromCents, pinlessMaxCents, design],
  )
  res.json(rows[0])
})

const COLUMNS = 'id, name, kind, active, rounding_step_cents AS "roundingStepCents", rounding_rule AS "roundingRule"'

// What the till shows as payment buttons.
settingsRouter.get('/payment-methods', async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT id, name, kind, rounding_step_cents AS "roundingStepCents", rounding_rule AS "roundingRule",
            kind = 'mobile' AND $2 AS "asksPhone"
     FROM payment_methods WHERE store_id = $1 AND active ORDER BY id`,
    [storeId, config.moncash !== null],
  )
  res.json({ paymentMethods: rows })
})

// The back-office view: switched-off methods too, since old tickets still use them.
settingsRouter.get('/store/payment-methods', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM payment_methods WHERE store_id = $1 ORDER BY id`, [storeId])
  res.json({ paymentMethods: rows })
})

const name = z.string().trim().min(1).max(40)
// Cash exists once per store; mobile money needs a provider behind it, so neither is created by hand.
const createBody = z.object({ name, kind: z.enum(['card', 'other']) })
const updateBody = z.object({
  name,
  active: z.boolean(),
  roundingStepCents: z.literal([100, 500, 1000, 2500, 5000]).nullable(), // 1, 5, 10, 25 and 50 HTG
  roundingRule: z.enum(['nearest', 'up', 'down']),
})
const conflict = wordConflict({ payment_methods_store_name_key: ['method_exists', 'Un moyen de paiement porte déjà ce nom'] })

settingsRouter.post('/store/payment-methods', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const body = createBody.parse(req.body)
  const { rows } = await pool
    .query(`INSERT INTO payment_methods (store_id, name, kind) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`, [storeId, body.name, body.kind])
    .catch(conflict)
  res.status(201).json(rows[0])
})

// Never deleted: payments point to it. Renaming leaves old tickets alone, they keep their own copy of the name.
settingsRouter.put('/store/payment-methods/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const id = z.coerce.number().int().positive().parse(req.params.id)
  const body = updateBody.parse(req.body)
  const method = await withTransaction(async (db) => {
    const { rows } = await db.query<{ kind: string }>('SELECT kind FROM payment_methods WHERE id = $1 AND store_id = $2 FOR UPDATE', [id, storeId])
    if (!rows[0]) throw new HttpError(404, 'payment_method_not_found', 'Moyen de paiement introuvable')
    const cash = rows[0].kind === 'cash'
    if (cash && !body.active) throw new HttpError(422, 'cash_required', 'Les espèces restent toujours disponibles à la caisse')
    if (!cash && body.roundingStepCents !== null) throw new HttpError(422, 'rounding_cash_only', 'L’arrondi ne concerne que les espèces')
    const updated = await db.query(
      `UPDATE payment_methods SET name = $2, active = $3, rounding_step_cents = $4, rounding_rule = $5 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, body.name, body.active, body.roundingStepCents, body.roundingRule],
    )
    return updated.rows[0]
  }).catch(conflict)
  res.json(method)
})
