import { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { cardDesignSchema } from '../payments/store-card.js'
import { ALL_RIGHTS, TILL_RIGHTS } from '../rights.js'

export const settingsRouter = Router()

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((t) => t || null)
const receiptBody = z.object({
  header: z.string().trim().max(200).default(''),
  footer: z.string().trim().max(200),
  language: z.enum(['fr', 'ht']).default('fr'),
  taxNumber: text(30).default(null),
})
const RECEIPT = `receipt_header AS header, receipt_footer AS footer, receipt_language AS language, tax_number AS "taxNumber"`

// Everything printed around a sale, also read by the till.
settingsRouter.get('/settings/receipt', async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${RECEIPT}, address, phone FROM stores WHERE id = $1`, [authOf(res.locals).storeId])
  res.json(rows[0])
})

settingsRouter.put('/settings/receipt', requireRight('settings'), async (req, res) => {
  const r = receiptBody.parse(req.body)
  const { rows } = await pool.query(
    `UPDATE stores SET receipt_header = $2, receipt_footer = $3, receipt_language = $4, tax_number = $5 WHERE id = $1 RETURNING ${RECEIPT}`,
    [authOf(res.locals).storeId, r.header, r.footer, r.language, r.taxNumber],
  )
  res.json(rows[0])
})

const storeBody = z.object({ name: z.string().trim().min(1).max(40), address: z.string().trim().max(80), phone: text(25).optional() })

// Read through /me, which every screen already has.
settingsRouter.put('/settings/store', requireRight('settings'), async (req, res) => {
  const { name, address, phone } = storeBody.parse(req.body)
  const { rows } = await pool.query(
    'UPDATE stores SET name = $2, address = $3, phone = CASE WHEN $4 THEN $5 ELSE phone END WHERE id = $1 RETURNING name, address, phone',
    [authOf(res.locals).storeId, name, address, phone !== undefined, phone ?? null],
  )
  res.json(rows[0])
})

// Who may do what. A manager may read it; only the owner decides.
const rightsBody = z.object({ seller: z.array(z.enum(TILL_RIGHTS)), manager: z.array(z.enum(ALL_RIGHTS)) })
const CHOSEN_RIGHTS = 'seller_rights AS seller, manager_rights AS manager'

settingsRouter.get('/settings/rights', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${CHOSEN_RIGHTS} FROM businesses WHERE id = $1`, [authOf(res.locals).businessId])
  res.json(rows[0])
})

settingsRouter.put('/settings/rights', requireRole('owner'), async (req, res) => {
  const { seller, manager } = rightsBody.parse(req.body)
  const { rows } = await pool.query(`UPDATE businesses SET seller_rights = $2, manager_rights = $3 WHERE id = $1 RETURNING ${CHOSEN_RIGHTS}`, [
    authOf(res.locals).businessId,
    [...new Set(seller)],
    [...new Set(manager)],
  ])
  res.json(rows[0])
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

// What the till shows as payment buttons. Mobile money only with the business's own MonCash account (it asks for the
// customer's number), or the simulator outside production; otherwise the button is not there (`active` stays the owner's).
settingsRouter.get('/payment-methods', async (_req, res) => {
  const { storeId, businessId } = authOf(res.locals)
  const { rows } = await pool.query(
    `WITH moncash AS (SELECT EXISTS (SELECT 1 FROM moncash_accounts WHERE business_id = $2) AS connected)
     SELECT id, name, kind, rounding_step_cents AS "roundingStepCents", rounding_rule AS "roundingRule",
            kind = 'mobile' AND moncash.connected AS "asksPhone"
     FROM payment_methods, moncash WHERE store_id = $1 AND active AND (kind <> 'mobile' OR moncash.connected OR $3) ORDER BY id`,
    [storeId, businessId, config.mobileSimulator],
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

settingsRouter.post('/store/payment-methods', requireRight('settings'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const body = createBody.parse(req.body)
  const { rows } = await pool
    .query(`INSERT INTO payment_methods (store_id, name, kind) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`, [storeId, body.name, body.kind])
    .catch(conflict)
  res.status(201).json(rows[0])
})

// Never deleted: payments point to it. Renaming leaves old tickets alone, they keep their own copy of the name.
settingsRouter.put('/store/payment-methods/:id', requireRight('settings'), async (req, res) => {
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
