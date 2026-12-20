import type pg from 'pg'
import { z } from 'zod'
import { emailSchema } from './auth.js'
import { HttpError, wordConflict } from './http.js'
import { phoneSchema } from './phone.js'

export const customerName = z.string().trim().min(1).max(60)
/** An empty box is no phone, not a wrong one. */
export const customerPhone = z.union([z.literal('').transform(() => null), phoneSchema]).nullish()

export const customerEmail = z.union([z.literal('').transform(() => null), emailSchema]).nullish()
export const customerAddress = z.string().trim().max(160).nullish()
export const customerNote = z.string().trim().max(200).nullish()

export const customerNotFound = () => new HttpError(404, 'customer_not_found', 'Client introuvable')
export const customerConflict = wordConflict({ customers_phone_key: ['customer_exists', 'Un client a déjà ce numéro de téléphone'] })

type NewCustomer = {
  businessId: number
  employeeId: number
  fullName: string
  phone: string | null
  note?: string | null
  email?: string | null
  address?: string | null
}

export async function createCustomer(db: pg.PoolClient, c: NewCustomer): Promise<number> {
  // Two customers created at the same moment wait for each other here, so they never take the same number.
  await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE', [c.businessId])
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO customers (business_id, number, full_name, phone, note, created_by, email, address)
     VALUES ($1, (SELECT coalesce(max(number), 0) + 1 FROM customers WHERE business_id = $1), $2, $3, $4, $5, $6, $7) RETURNING id`,
    [c.businessId, c.fullName, c.phone, c.note || null, c.employeeId, c.email || null, c.address || null],
  )
  return rows[0]!.id
}

export type CardProgress = {
  rule: 'free' | 'sold' | 'purchases' | 'amount'
  earned: boolean
  done: number // purchases, or cents spent
  target: number | null // null when there is nothing to count
  productName: string | null
}

// What a customer's sales are worth for the card. Cancelled ones count for nothing, and a refunded part is taken away.
const PURCHASES = `FROM customers c JOIN businesses b ON b.id = c.business_id,
  LATERAL (
    SELECT (count(*) FILTER (WHERE net > 0 AND net >= b.card_rule_min_cents))::int AS purchases,
           coalesce(sum(net), 0)::float AS spent, coalesce(bool_or(cards > 0), false) AS bought
    FROM (SELECT t.total_cents - coalesce((SELECT sum(r.total_cents) FROM tickets r WHERE r.refund_of = t.id AND r.status = 'completed'), 0) AS net,
                 (SELECT sum(CASE WHEN x.kind = 'sale' THEN i.quantity ELSE -i.quantity END) FROM tickets x JOIN ticket_items i ON i.ticket_id = x.id
                  WHERE (x.id = t.id OR x.refund_of = t.id) AND x.status = 'completed' AND i.product_id = b.card_rule_product_id) AS cards
          FROM tickets t WHERE t.customer_id = c.id AND t.kind = 'sale' AND t.status = 'completed') sales
  ) s`

/** How far a customer is from a card. */
export async function cardProgress(db: pg.Pool | pg.PoolClient, businessId: number, customerId: number): Promise<CardProgress> {
  const { rows } = await db.query<{
    rule: CardProgress['rule']
    kept: boolean
    purchases: number
    spent: number
    bought: boolean
    need: number | null
    amount: number | null
    product: string | null
  }>(
    `SELECT b.card_rule AS rule, c.card_earned_at IS NOT NULL AS kept, b.card_rule_purchases AS need, b.card_rule_amount_cents AS amount,
            (SELECT name FROM products WHERE id = b.card_rule_product_id) AS product, s.purchases, s.spent, s.bought
     ${PURCHASES} WHERE c.id = $1 AND c.business_id = $2`,
    [customerId, businessId],
  )
  const p = rows[0]
  if (!p) throw customerNotFound()
  const [done, target] = p.rule === 'purchases' ? [p.purchases, p.need] : p.rule === 'amount' ? [p.spent, p.amount] : [0, null]
  const reached = p.rule === 'free' || (p.rule === 'sold' && p.bought) || (target !== null && done >= target)
  return { rule: p.rule, earned: p.kept || reached, done, target, productName: p.rule === 'sold' ? p.product : null }
}

/** Remembers the cards just earned: by one customer after a sale, by everybody after a new rule. Returns how many. */
export async function markEarned(db: pg.Pool | pg.PoolClient, businessId: number, customerId: number | null = null): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE customers SET card_earned_at = now() WHERE id IN (
       SELECT c.id ${PURCHASES}
       WHERE c.business_id = $1 AND ($2::int IS NULL OR c.id = $2) AND c.card_earned_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM store_cards k WHERE k.customer_id = c.id)
         AND ((b.card_rule = 'purchases' AND s.purchases >= b.card_rule_purchases) OR (b.card_rule = 'amount' AND s.spent >= b.card_rule_amount_cents)))`,
    [businessId, customerId],
  )
  return rowCount ?? 0
}
