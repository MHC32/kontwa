import { randomInt } from 'node:crypto'
import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, approverFor, authOf, pinSchema } from '../auth.js'
import { type Component, lockWithParts, recipeCost, times } from '../components.js'
import { tellCustomer } from '../customer-phones.js'
import { customerNotFound, markEarned } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { changesBetween, sendToKitchen, serviceSchema } from '../kitchen.js'
import { lineKey, lineQuantity, linesSchema } from '../lines.js'
import { LINE_OPTIONS, readOptions } from '../modifiers.js'
import { discountCents, lineTotalCents, type RoundingRule, refundLineCents, roundCash, spreadDiscount } from '../money.js'
import { formatHtg, notify } from '../notifications.js'
import { cardTokenSchema, chargeCard, moveBalance, readTap } from '../payments/store-card.js'
import { TIMEZONE } from '../period.js'
import { movePoints, POINT_CENTS, pointsFor, pointsKept, TICKET_POINTS, vouchFor, whoIsPresent } from '../points.js'
import { computeReport } from '../report.js'
import { TILL_RIGHTS } from '../rights.js'
import { returningShift, sellingShift } from '../shift.js'
import { type LockedProduct, lockProducts, moveStock } from '../stock.js'
import { type LineTax, lineTaxes, refundTaxes, sumTaxes, TICKET_DISCOUNTS, TICKET_TAXES, taxesOf, writeLineTaxes } from '../taxes.js'
import { savedLines, takeOpenTicket } from './open-tickets.js'

// Cash: the till sends what the customer handed over, the server works out what is due and the change.
// Other methods: the till sends the amount charged on them.
const paymentInput = z.union([
  z.object({ methodId: z.number().int().positive(), tenderedCents: z.number().int().nonnegative() }).strict(),
  z.object({ methodId: z.number().int().positive(), amountCents: z.number().int().positive() }).strict(),
  // Mobile money: an already accepted payment intent (see payments/mobile.ts), never a typed amount.
  z.object({ methodId: z.number().int().positive(), intentId: z.number().int().positive() }).strict(),
  // Store card: the code read from the chip, and the PIN above a set amount (see payments/store-card.ts).
  z
    .object({
      methodId: z.number().int().positive(),
      amountCents: z.number().int().positive(),
      cardToken: cardTokenSchema,
      pin: pinSchema.optional(),
    })
    .strict(),
  // Points of the customer of this sale, in whole points.
  z.object({ methodId: z.number().int().positive(), points: z.number().int().positive().max(1_000_000) }).strict(),
])

const createBody = z
  .object({
    clientId: z.uuid(), // created by the till, one per sale: resending it never sells twice
    items: linesSchema,
    customerId: z.number().int().positive().optional(), // otherwise the owner of the store card that pays
    customerToken: cardTokenSchema.optional(), // their card or phone, read at the till: needed to pay with their points
    discountIds: z
      .array(z.number().int().positive())
      .max(5)
      .refine((ids) => new Set(ids).size === ids.length, 'Duplicate discount')
      .default([]),
    note: z.string().trim().max(200).optional(),
    service: serviceSchema, // in a restaurant
    openTicket: z.object({ id: z.number().int().positive(), version: z.number().int().positive() }).optional(), // put aside, now being paid
    // Sold while the connection was cut, and sent later by whoever is at the till then.
    offline: z.object({ soldAt: z.iso.datetime(), employeeId: z.number().int().positive(), totalCents: z.number().int().positive() }).optional(),
    approverPin: pinSchema.optional(), // a manager's, for a reserved discount or a dish taken off the order
    payments: z
      .array(paymentInput)
      .min(1)
      .max(5)
      .refine((payments) => payments.filter((p) => 'cardToken' in p).length <= 1, 'One store card per ticket')
      .refine((payments) => payments.filter((p) => 'points' in p).length <= 1, 'Points once per ticket'),
  })
  // A card, a phone or points need the server's word before the goods leave.
  .refine((b) => !b.offline || b.payments.every((p) => 'tenderedCents' in p || ('amountCents' in p && !('cardToken' in p))), 'Not offline')

const listQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

const reportQuery = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
})

const newCode = () =>
  `KT${Date.now().toString(36).toUpperCase()}${randomInt(36 ** 3)
    .toString(36)
    .toUpperCase()
    .padStart(3, '0')}`

type SaleBody = z.infer<typeof createBody>
type Ticket = {
  id: number
  kind: 'sale' | 'refund'
  refundOf: number | null
  clientId: string
  code: string
  createdAt: Date
  totalCents: number // what is paid, discount taken away
  roundingCents: number
  changeCents: number
  discounts: Array<{ id: number; name: string; cents: number }>
  note: string | null
  service: string | null
  orderName: string | null // "Table 4"
  recordedAt: Date | null // sold without a connection: when it arrived
  customer: { id: number; name: string } | null
  items: Array<{
    lineId: number
    saleLineId: number | null // on a refund: the line it pays back
    productId: number
    quantity: number
    name: string
    options: Array<{ id: number | null; name: string; priceCents: number }>
    note: string | null
    unitPriceCents: number // extras included
    discountCents: number
    lineTotalCents: number
  }>
  payments: Array<{
    methodId: number
    name: string
    kind: string
    amountCents: number
    tenderedCents: number | null
    changeCents: number
    status: string
    intentId: number | null
    card: { id: number; balanceCents: number } | null // what the receipt shows: the card and what is left on it
  }>
}

type Method = {
  id: number
  name: string
  kind: 'cash' | 'mobile' | 'card' | 'store_card' | 'points' | 'other'
  rounding_step_cents: number | null
  rounding_rule: RoundingRule
}
type PaymentRow = {
  method: Method
  amountCents: number
  tenderedCents: number | null
  changeCents: number
  intentId: number | null
  cardId: number | null
}
type Intent = { id: number; method_id: number; status: string; amount_cents: number; used: boolean }
const FIELD_BY_KIND = {
  cash: 'tenderedCents',
  mobile: 'intentId',
  card: 'amountCents',
  store_card: 'cardToken',
  points: 'points',
  other: 'amountCents',
} as const

/**
 * Splits the bill between methods. Non-cash amounts are taken as given; cash pays what is left,
 * rounded to the coins in circulation. Returns the rows to store and the rounding difference.
 */
function settle(
  totalCents: number,
  input: SaleBody['payments'],
  methods: Map<number, Method>,
  intents: Map<number, Intent>,
  storeCardId: number | null,
) {
  const rows: PaymentRow[] = []
  let cash: { method: Method; tenderedCents: number } | undefined
  let nonCashCents = 0
  for (const p of input) {
    const method = methods.get(p.methodId)
    if (!method) throw new HttpError(404, 'payment_method_not_found', `Moyen de paiement ${p.methodId} introuvable`)
    const field = FIELD_BY_KIND[method.kind]
    const isStoreCard = method.kind === 'store_card'
    if (!(field in p) || 'cardToken' in p !== isStoreCard) throw new HttpError(400, 'invalid_payment', `${method.name} : envoyer ${field}`)
    if ('tenderedCents' in p) {
      if (cash) throw new HttpError(400, 'invalid_payment', 'Un seul paiement en espèces par ticket')
      cash = { method, tenderedCents: p.tenderedCents }
    } else if ('intentId' in p) {
      const intent = intents.get(p.intentId)
      if (!intent || intent.method_id !== method.id) throw new HttpError(404, 'payment_not_found', 'Paiement mobile introuvable')
      if (intent.status !== 'accepted') throw new HttpError(409, 'payment_not_accepted', `Paiement mobile ${intent.status}`)
      if (intent.used) throw new HttpError(409, 'payment_already_used', 'Ce paiement a déjà servi pour un autre ticket')
      nonCashCents += intent.amount_cents
      rows.push({ method, amountCents: intent.amount_cents, tenderedCents: null, changeCents: 0, intentId: intent.id, cardId: null })
    } else if ('points' in p) {
      const amountCents = p.points * POINT_CENTS
      nonCashCents += amountCents
      rows.push({ method, amountCents, tenderedCents: null, changeCents: 0, intentId: null, cardId: null })
    } else {
      nonCashCents += p.amountCents
      rows.push({ method, amountCents: p.amountCents, tenderedCents: null, changeCents: 0, intentId: null, cardId: isStoreCard ? storeCardId : null })
    }
  }

  const leftCents = totalCents - nonCashCents
  if (leftCents < 0 || (cash && leftCents === 0)) throw new HttpError(422, 'overpaid', 'Les paiements dépassent le total')
  if (!cash) {
    if (leftCents > 0) throw new HttpError(422, 'amount_insufficient', 'Montant reçu insuffisant')
    return { rows, roundingCents: 0 }
  }
  // Rounding only touches the cash part: a card pays to the cent.
  const dueCents = roundCash(leftCents, cash.method.rounding_step_cents, cash.method.rounding_rule)
  if (cash.tenderedCents < dueCents) throw new HttpError(422, 'amount_insufficient', 'Montant reçu insuffisant')
  // Rounded down to nothing (1,50 HTG left, 5 HTG coins): no cash changes hands, so no cash line.
  if (dueCents > 0) {
    rows.push({
      method: cash.method,
      amountCents: dueCents,
      tenderedCents: cash.tenderedCents,
      changeCents: cash.tenderedCents - dueCents,
      intentId: null,
      cardId: null,
    })
  }
  return { rows, roundingCents: dueCents - leftCents }
}

/** The ticket as the API returns it, the same whether just created or already recorded. */
async function findByClientId(db: pg.Pool | pg.PoolClient, storeId: number, clientId: string): Promise<Ticket | undefined> {
  const { rows } = await db.query<Ticket>(
    `SELECT t.id, t.kind, t.refund_of AS "refundOf", t.client_id AS "clientId", t.code, t.created_at AS "createdAt", t.total_cents AS "totalCents",
            t.rounding_cents AS "roundingCents", ${TICKET_TAXES} AS taxes, ${TICKET_POINTS} AS points,
            (SELECT coalesce(sum(change_cents), 0)::int FROM payments WHERE ticket_id = t.id) AS "changeCents",
            ${TICKET_DISCOUNTS} AS discounts, t.note, t.service, t.order_name AS "orderName", t.recorded_at AS "recordedAt",
            (SELECT json_build_object('id', c.id, 'name', c.full_name, 'phone', c.phone) FROM customers c WHERE c.id = t.customer_id) AS customer,
            (SELECT json_agg(json_build_object('lineId', i.id, 'saleLineId', i.sale_line_id, 'productId', product_id, 'quantity', quantity, 'name', name, 'options', ${LINE_OPTIONS}, 'note', i.note,
                                               'unitPriceCents', unit_price_cents, 'discountCents', discount_cents, 'lineTotalCents', line_total_cents, 'addedTaxCents', added_tax_cents,
                                               'soldBy', (SELECT sold_by FROM products WHERE id = i.product_id)) ORDER BY product_id, i.id)
             FROM ticket_items i WHERE ticket_id = t.id) AS items,
            (SELECT json_agg(json_build_object('methodId', method_id, 'name', method_name, 'kind', kind,
                                               'amountCents', amount_cents, 'tenderedCents', tendered_cents,
                                               'changeCents', change_cents, 'status', status, 'intentId', intent_id,
                                               'card', (SELECT json_build_object('id', m.card_id, 'balanceCents', m.balance_after_cents)
                                                        FROM store_card_movements m
                                                        WHERE m.ticket_id = t.id AND m.card_id = payments.card_id AND m.kind <> 'cancel')) ORDER BY id)
             FROM payments WHERE ticket_id = t.id) AS payments
     FROM tickets t
     WHERE t.store_id = $1 AND t.client_id = $2`,
    [storeId, clientId],
  )
  return rows[0]
}

/** A resent sale must be the same sale: a reused id with other content is a bug on the till, not a retry. */
const itemsKey = (items: Array<{ productId: number; quantity: number; optionIds: number[]; note: string | null }>) =>
  items
    .map((i) => `${lineKey(i)}x${i.quantity}`)
    .sort()
    .join(',')
// ponytail: an option erased between the sale and its resend has lost its id, so that resend is refused; the ticket is safe.
const asSent = (items: Ticket['items']) => items.map((i) => ({ ...i, optionIds: i.options.map((o) => o.id ?? 0) }))
const idsKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join()
const clientIdReused = () => new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')

// ponytail: a typed price is not compared, so a resent sale with another typed price returns the first ticket.
function assertSameSale(ticket: Ticket, body: SaleBody): Ticket {
  if (ticket.kind !== 'sale') throw clientIdReused()
  // What the till sent for each payment: the cash handed over, or the amount charged.
  const paid = (
    payments: Array<{ methodId: number; tenderedCents?: number | null; amountCents?: number; intentId?: number | null; points?: number }>,
  ) =>
    payments
      .map((p) => `${p.methodId}:${p.tenderedCents ?? (p.intentId ? `intent${p.intentId}` : p.points ? p.points * POINT_CENTS : p.amountCents)}`)
      .sort()
      .join(',')
  if (
    (body.customerId !== undefined && body.customerId !== ticket.customer?.id) ||
    idsKey(ticket.discounts.map((d) => d.id)) !== idsKey(body.discountIds) ||
    itemsKey(asSent(ticket.items)) !== itemsKey(body.items) ||
    paid(ticket.payments) !== paid(body.payments)
  ) {
    throw clientIdReused()
  }
  return ticket
}

/** Same rule for refunds: the same id must mean the same refund of the same sale. */
function assertSameRefund(ticket: Ticket, saleId: number, body: RefundBody): Ticket {
  const same = body.items.every((i) =>
    ticket.items.some((t) => t.productId === i.productId && t.quantity === i.quantity && (i.lineId === undefined || i.lineId === t.saleLineId)),
  )
  if (ticket.kind !== 'refund' || ticket.refundOf !== saleId || ticket.items.length !== body.items.length || !same) throw clientIdReused()
  return ticket
}

/** Cents of a ticket `t` paid, or given back, in points. */
const PAID_IN_POINTS = `(SELECT coalesce(sum(amount_cents), 0) FROM payments WHERE ticket_id = t.id AND kind = 'points')`

const isDuplicateSale = (error: unknown) => (error as { constraint?: string }).constraint === 'tickets_store_client_key'

/** An item with a price sells at that price; an item without one sells at the price typed at the till. */
function priceOf(product: LockedProduct, typedCents: number | undefined, offline: boolean): number {
  if (product.priceCents === null) {
    if (typedCents === undefined) throw new HttpError(422, 'price_required', `${product.name} : saisir le prix`)
    return typedCents
  }
  // Without a connection the till only knew yesterday's price, and the customer has paid it. The ticket says it was sold offline.
  if (offline && typedCents !== undefined) return typedCents
  // A seller cannot lower a price set by the shop.
  if (typedCents !== undefined) throw new HttpError(422, 'price_not_editable', `${product.name} a un prix fixe`)
  return product.priceCents
}

/** The discounts chosen at the till, checked against who gives them. One removed since still counts for a sale already made. */
async function findDiscounts(db: pg.PoolClient, me: Auth, ids: number[], { approved, offline }: { approved: boolean; offline: boolean }) {
  const { rows } = await db.query<{ id: number; name: string; kind: 'percent' | 'amount'; value: number; restricted: boolean }>(
    `SELECT id, name, kind, value, restricted FROM discounts d WHERE id = ANY($1::int[]) AND business_id = $2 AND (archived_at IS NULL OR $4)
       AND EXISTS (SELECT 1 FROM discount_stores WHERE discount_id = d.id AND store_id = $3) ORDER BY id`,
    [ids, me.businessId, me.storeId, offline],
  )
  if (rows.length !== ids.length) throw new HttpError(404, 'discount_not_found', 'Cette remise n’existe plus')
  if (rows.some((d) => d.restricted) && !approved && !me.rights.includes('discount')) {
    throw new HttpError(403, me.deviceId ? 'approval_required' : 'discount_restricted', 'Seul un responsable peut donner cette remise')
  }
  return rows
}

/** The code already printed on the customer's receipt: the till works it out the same way (back-office, till/offline.ts). */
const offlineCode = (clientId: string) => `HC${clientId.replaceAll('-', '').slice(0, 10).toUpperCase()}`

/** Whose sale it is: the person at the till, or the one who sold while the connection was cut. */
async function sellerOf(me: Auth, offline: SaleBody['offline']): Promise<number> {
  if (!offline || offline.employeeId === me.employeeId) return me.employeeId
  // Switched off since or not, they made the sale.
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM employees e WHERE id = $1 AND business_id = $2
       AND (role = 'owner' OR EXISTS (SELECT 1 FROM employee_stores WHERE employee_id = e.id AND store_id = $3))`,
    [offline.employeeId, me.businessId, me.storeId],
  )
  if (!rows[0]) throw new HttpError(404, 'employee_not_found', 'Ce vendeur ne travaille pas dans ce magasin')
  return rows[0].id
}

/** What one line takes off the shelves: the item itself, or its components. */
const takenBy = ({ productId, quantity }: { productId: number; quantity: number }, recipe: Component[] | undefined) =>
  recipe?.map((c) => ({ productId: c.componentId, quantity: times(c.quantity, quantity) })) ?? [{ productId, quantity }]

export const ticketsRouter = Router()

/** Asked before a payment starts, so a wrong PIN shows before the customer has paid. It opens nothing: the sale checks the PIN again. */
ticketsRouter.post('/approvals', async (req, res) => {
  const { right, pin } = z.object({ right: z.enum([...TILL_RIGHTS, 'customers']), pin: pinSchema }).parse(req.body)
  const approver = await approverFor(authOf(res.locals), right, pin)
  res.json({ approvedByName: approver?.fullName ?? null })
})

ticketsRouter.post('/tickets', async (req, res) => {
  const me = authOf(res.locals)
  const { businessId, storeId } = me
  const body = createBody.parse(req.body)
  const { clientId, items, offline } = body

  // Already recorded (the till resent it after losing the answer): same answer, nothing sold twice.
  const existing = await findByClientId(pool, storeId, clientId)
  if (existing) {
    res.status(200).json(assertSameSale(existing, body))
    return
  }

  const cardPayment = body.payments.find((p) => 'cardToken' in p)
  const tap = cardPayment ? await readTap(businessId, cardPayment.cardToken, cardPayment.pin) : null
  const employeeId = await sellerOf(me, offline)
  const ordered = body.openTicket && !offline ? await savedLines(me, body.openTicket, items, body.approverPin) : []
  const approver = body.discountIds.length && body.approverPin ? await approverFor(me, 'discount', body.approverPin) : null
  const spends = body.payments.some((p) => 'points' in p)
  // Not the card that pays: a friend's card may pay the rest of a customer's points.
  const present = spends && body.customerToken && body.customerToken !== cardPayment?.cardToken ? await whoIsPresent(me, body.customerToken) : null

  const [status, ticket] = await withTransaction(async (db) => {
    const orderName = body.openTicket ? await takeOpenTicket(db, storeId, body.openTicket, offline !== undefined) : null
    const shiftId = await sellingShift(db, storeId, employeeId, offline !== undefined)
    // Locked: two sales at once read the right stock, so each warning is accurate.
    const { byId, recipes } = await lockWithParts(
      db,
      { businessId, storeId },
      items.map((i) => i.productId),
    )

    let grossCents = 0
    const leaving = new Map<number, number>() // what each shelf loses, an item sold alone and inside another added up
    const options = await readOptions(db, items, (productId) => byId.get(productId)?.name ?? 'Article')
    const lines: Array<{ unitPriceCents: number; discountCents: number; lineTotalCents: number }> = []
    for (const [i, item] of items.entries()) {
      const product = byId.get(item.productId)
      if (!product) throw new HttpError(404, 'product_not_found', `Produit ${item.productId} introuvable`)
      if (!offline && (product.archived || !product.available)) throw new HttpError(422, 'product_archived', `${product.name} n’est plus en vente`)
      if (product.soldBy === 'unit' && !Number.isInteger(item.quantity)) {
        throw new HttpError(422, 'quantity_not_whole', `${product.name} se vend à l’unité`)
      }
      const unitPriceCents = priceOf(product, item.unitPriceCents, offline !== undefined) + options[i]!.reduce((sum, o) => sum + o.priceCents, 0)
      const line = { unitPriceCents, discountCents: 0, lineTotalCents: lineTotalCents(unitPriceCents, item.quantity) }
      lines.push(line)
      grossCents += line.lineTotalCents // the sum of lines already rounded, so the receipt always adds up
      for (const out of takenBy(item, recipes.get(item.productId))) leaving.set(out.productId, (leaving.get(out.productId) ?? 0) + out.quantity)
    }
    // Never block: the customer already holds the goods. The till shows the warning, the stock goes negative.
    const warnings = [...leaving].flatMap(([productId, quantity]) => {
      const { name, trackStock, stock } = byId.get(productId)!
      return trackStock && stock < quantity ? [{ productId, name, available: stock }] : []
    })
    const customerId = body.customerId ?? tap?.customerId ?? null
    if (body.customerId) {
      const known = await db.query('SELECT 1 FROM customers WHERE id = $1 AND business_id = $2', [body.customerId, businessId])
      if (!known.rowCount) throw customerNotFound()
    }
    const discounts = await findDiscounts(db, me, body.discountIds, { approved: approver !== null, offline: offline !== undefined })
    // Each one on the full price, then added up: 10 % and 5 % take off 15 %, in any order.
    const offs = discounts.map((d) => discountCents(grossCents, d))
    const offCents = offs.reduce((sum, cents) => sum + cents, 0)
    if (offCents > 0 && offCents >= grossCents) throw new HttpError(422, 'discount_too_big', 'La remise dépasse le total de la vente')
    // Written on each line, so reports by item and partial refunds stay exact.
    spreadDiscount(
      lines.map((l) => l.lineTotalCents),
      offCents,
    ).forEach((share, i) => {
      lines[i]!.discountCents = share
      lines[i]!.lineTotalCents -= share
    })
    const taxed = await taxesOf(
      db,
      storeId,
      items.map((i) => i.productId),
      body.service,
    )
    const taxes = lines.map((line, i) => lineTaxes(line.lineTotalCents, taxed.get(items[i]!.productId)))
    const addedTaxCents = sumTaxes(taxes.flat(), false)
    const totalCents = grossCents - offCents + addedTaxCents
    // An extra, a discount or a tax changed meanwhile: nothing is written that differs from the receipt in the customer's hand.
    if (offline && offline.totalCents !== totalCents) {
      throw new HttpError(409, 'offline_total_changed', 'Un supplément, une remise ou une taxe a changé depuis cette vente : refaites-la à la main')
    }
    // Mobile money even when switched off: it only counts with an accepted payment, so the customer has already paid.
    const { rows: methodRows } = await db.query<Method>(
      `SELECT id, name, kind, rounding_step_cents, rounding_rule FROM payment_methods WHERE store_id = $1 AND (active OR kind = 'mobile')`,
      [storeId],
    )
    // Lock the mobile payments used here, so another ticket cannot take the same one meanwhile.
    const intentIds = body.payments.flatMap((p) => ('intentId' in p ? [p.intentId] : []))
    const { rows: intentRows } = intentIds.length
      ? await db.query<Intent>(
          `SELECT i.id, i.method_id, i.status, i.amount_cents,
                  EXISTS (SELECT 1 FROM payments WHERE intent_id = i.id) AS used
           FROM payment_intents i WHERE i.store_id = $1 AND i.id = ANY($2::int[]) FOR UPDATE OF i`,
          [storeId, intentIds],
        )
      : { rows: [] }
    const { rows: paymentRows, roundingCents } = settle(
      totalCents,
      body.payments,
      new Map(methodRows.map((m) => [m.id, m])),
      new Map(intentRows.map((i) => [i.id, i])),
      tap?.cardId ?? null,
    )
    const spentPoints = body.payments.reduce((sum, p) => sum + ('points' in p ? p.points : 0), 0)
    if (spentPoints && customerId === null) throw new HttpError(422, 'customer_required', 'Choisissez le client qui paie avec ses points')
    const pointsApprover =
      spentPoints && customerId
        ? await vouchFor(me, customerId, [tap, present].find((r) => r?.customerId === customerId)?.customerId, body.approverPin)
        : null
    const { rows: program } = await db.query<{ rate: number }>('SELECT points_rate AS rate FROM businesses WHERE id = $1', [businessId])
    // Not on a tax, which is not ours, nor on the part paid with points.
    const earnedPoints = customerId === null ? 0 : pointsFor(totalCents - addedTaxCents - spentPoints * POINT_CENTS, program[0]!.rate)

    const { rows } = await db.query<{ id: number; code: string }>(
      `INSERT INTO tickets (client_id, code, store_id, employee_id, total_cents, rounding_cents, shift_id, discount_cents, customer_id, added_tax_cents, approved_by, points_earned, note, service, order_name, created_at, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $15, $16, least(coalesce($14::timestamptz, now()), now()), CASE WHEN $14::timestamptz IS NOT NULL THEN now() END) RETURNING id, code`,
      [
        clientId,
        offline ? offlineCode(clientId) : newCode(),
        storeId,
        employeeId,
        totalCents,
        roundingCents,
        shiftId,
        offCents,
        customerId,
        addedTaxCents,
        (discounts.some((d) => d.restricted) ? approver?.id : undefined) ?? pointsApprover?.id ?? null,
        earnedPoints,
        body.note || null,
        offline?.soldAt ?? null,
        body.service,
        orderName,
      ],
    )
    const created = rows[0]!
    if (!offline) {
      // Sold without being put aside first: called by the end of the code printed on the receipt.
      const order = { openTicketId: null, name: orderName ?? `Comptoir ${created.code.slice(-3)}`, service: body.service, note: body.note || null }
      await sendToKitchen(db, me, order, changesBetween(ordered, items))
    }
    for (const [i, d] of discounts.entries()) {
      await db.query('INSERT INTO ticket_discounts (ticket_id, discount_id, name, cents) VALUES ($1, $2, $3, $4)', [
        created.id,
        d.id,
        d.name,
        offs[i],
      ])
    }
    if (customerId !== null) {
      const move = { customerId, storeId, employeeId, ticketId: created.id }
      await movePoints(db, { ...move, kind: 'spent', points: -spentPoints })
      await movePoints(db, { ...move, kind: 'earned', points: earnedPoints })
    }
    for (const p of paymentRows) {
      await db.query(
        `INSERT INTO payments (ticket_id, method_id, method_name, kind, amount_cents, tendered_cents, change_cents, intent_id, card_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [created.id, p.method.id, p.method.name, p.method.kind, p.amountCents, p.tenderedCents, p.changeCents, p.intentId, p.cardId],
      )
      // Same transaction as the ticket: the card is never charged without a sale, nor the reverse.
      if (tap && p.cardId) await chargeCard(db, tap, { amountCents: p.amountCents, employeeId, storeId, ticketId: created.id })
    }
    if (present?.phoneTap) {
      const once = await db.query('UPDATE phone_taps SET ticket_id = $2 WHERE token_hash = $1 AND ticket_id IS NULL AND expires_at > now()', [
        present.phoneTap,
        created.id,
      ])
      if (!once.rowCount) throw new HttpError(409, 'phone_code_used', 'Relisez le téléphone du client : ce code a déjà servi')
    }
    for (const [i, item] of items.entries()) {
      const product = byId.get(item.productId)!
      const line = lines[i]!
      const recipe = recipes.get(product.id) ?? []
      const { rows: written } = await db.query<{ id: number }>(
        `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity, cost_cents, line_total_cents, discount_cents, included_tax_cents, added_tax_cents, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          created.id,
          product.id,
          product.name,
          line.unitPriceCents,
          item.quantity,
          recipe.length ? recipeCost(recipe, byId) : product.costCents,
          line.lineTotalCents,
          line.discountCents,
          sumTaxes(taxes[i]!, true),
          sumTaxes(taxes[i]!, false),
          item.note || null,
        ],
      )
      await writeLineTaxes(db, written[0]!.id, taxes[i]!)
      for (const o of options[i]!) {
        await db.query('INSERT INTO ticket_item_options (line_id, option_id, group_name, name, price_cents) VALUES ($1, $2, $3, $4, $5)', [
          written[0]!.id,
          o.id,
          o.groupName,
          o.name,
          o.priceCents,
        ])
      }
      for (const c of recipe) {
        await db.query('INSERT INTO ticket_item_components (line_id, component_id, quantity) VALUES ($1, $2, $3)', [
          written[0]!.id,
          c.componentId,
          c.quantity,
        ])
      }
      for (const out of takenBy(item, recipes.get(item.productId))) {
        await moveStock(db, { storeId, productId: out.productId, quantity: -out.quantity, reason: 'sale', employeeId, ticketId: created.id })
      }
    }
    const ticket = (await findByClientId(db, storeId, clientId))!
    if (customerId !== null) {
      const points = earnedPoints - spentPoints
      const said = points ? ` ${points > 0 ? '+' : '−'}${Math.abs(points)} pwen.` : ''
      await tellCustomer(db, { customerId, tag: created.code, text: `Achat de ${formatHtg(totalCents)}.${said}` })
    }
    const cardEarned = customerId !== null && (await markEarned(db, businessId, customerId)) > 0
    // ponytail: these two are only in the first answer; a replay returns the ticket without them.
    return [201, { ...ticket, ...(warnings.length && { warnings }), ...(cardEarned && { cardEarned }) }] as const
  }).catch(async (error) => {
    // Two copies sent at the same moment: both passed the check above, the UNIQUE constraint let one through.
    // Backstop for the lock above: the UNIQUE constraint never lets one mobile payment pay two tickets.
    if ((error as { constraint?: string }).constraint === 'payments_intent_key') {
      throw new HttpError(409, 'payment_already_used', 'Ce paiement a déjà servi pour un autre ticket')
    }
    if (!isDuplicateSale(error)) throw error
    return [200, assertSameSale((await findByClientId(pool, storeId, clientId))!, body)] as const
  })
  res.status(status).json(ticket)
})

ticketsRouter.get('/tickets', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const { before, limit } = listQuery.parse(req.query)
  const { rows } = await pool.query(
    `SELECT id, code, kind, total_cents AS "totalCents", status, created_at AS "createdAt"
     FROM tickets WHERE employee_id = $1 AND ($2::int IS NULL OR id < $2)
     ORDER BY id DESC LIMIT $3`,
    [employeeId, before ?? null, limit],
  )
  res.json({ tickets: rows, nextBefore: rows.length === limit ? rows.at(-1)!.id : null })
})

const cancelBody = z.object({ reason: z.string().trim().min(1).max(200), approverPin: pinSchema.optional() })

// Takes the right to, or the PIN of someone who has it. The ticket stays, marked with who, when and why.
ticketsRouter.post('/tickets/:id/cancel', async (req, res) => {
  const me = authOf(res.locals)
  const { employeeId, businessId, storeId } = me
  const id = z.coerce.number().int().positive().parse(req.params.id)
  const { reason, approverPin } = cancelBody.parse(req.body)
  const approver = await approverFor(me, 'cancel', approverPin)
  const cancelled = await withTransaction(async (db) => {
    // FOR UPDATE: two managers cancelling at once cannot both put the stock back.
    const { rows } = await db.query<{ status: string; kind: string; shift_id: number | null; has_refunds: boolean }>(
      `SELECT t.status, t.kind, t.shift_id,
              EXISTS (SELECT 1 FROM tickets r WHERE r.refund_of = t.id AND r.status = 'completed') AS has_refunds
       FROM tickets t WHERE t.id = $1 AND t.store_id = $2 FOR UPDATE OF t`,
      [id, storeId],
    )
    const ticket = rows[0]
    if (!ticket) throw new HttpError(404, 'ticket_not_found', 'Ticket introuvable')
    if (ticket.status === 'cancelled') throw new HttpError(409, 'already_cancelled', 'Ce ticket est déjà annulé')
    // Cancelling a refund would take goods back off the shelf, and cancelling a refunded sale would put
    // its stock back twice: in both cases the right move is another refund, not a cancel.
    if (ticket.kind === 'refund') throw new HttpError(409, 'not_cancellable', 'Un remboursement ne s’annule pas')
    if (ticket.has_refunds) throw new HttpError(409, 'has_refunds', 'Cette vente a déjà un remboursement : remboursez le reste')
    // Money on a store card is ours to give back, so it returns at once.
    const { rows: charged } = await db.query<{ card_id: number; amount_cents: number }>(
      'SELECT card_id, amount_cents FROM payments WHERE ticket_id = $1 AND card_id IS NOT NULL',
      [id],
    )
    for (const p of charged)
      await moveBalance(db, { kind: 'cancel', cardId: p.card_id, amountCents: p.amount_cents, employeeId, storeId, ticketId: id })
    const { rows: pointed } = await db.query<{ customer_id: number; points: number }>(
      'SELECT customer_id, sum(points)::int AS points FROM point_movements WHERE ticket_id = $1 GROUP BY customer_id',
      [id],
    )
    for (const p of pointed) await movePoints(db, { kind: 'cancel', customerId: p.customer_id, points: -p.points, storeId, employeeId, ticketId: id })
    // ponytail: other methods return no money by themselves; it is given back by hand or by a refund.
    const { rows: sold } = await db.query<{ product_id: number; quantity: number }>(
      // What really left the shelves: the item, or the components it was made of that day.
      `SELECT coalesce(c.component_id, i.product_id) AS product_id, (i.quantity * coalesce(c.quantity, 1))::numeric(12, 3)::float AS quantity
       FROM ticket_items i LEFT JOIN ticket_item_components c ON c.line_id = i.id WHERE i.ticket_id = $1`,
      [id],
    )
    await lockProducts(
      db,
      { businessId, storeId },
      sold.map((line) => line.product_id),
    )
    for (const line of sold)
      await moveStock(db, { storeId, productId: line.product_id, quantity: line.quantity, reason: 'cancel', employeeId, ticketId: id })
    const updated = await db.query(
      `UPDATE tickets SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3, cancel_shift_id = $4, cancel_approved_by = $5
       WHERE id = $1
       RETURNING id, status, cancelled_at AS "cancelledAt", cancelled_by AS "cancelledBy", cancel_reason AS "cancelReason"`,
      [id, employeeId, reason, await returningShift(db, storeId, employeeId, ticket.shift_id), approver?.id ?? null],
    )
    return updated.rows[0]
  })
  res.json(cancelled)
})

const refundBody = z.object({
  clientId: z.uuid(), // created by the till, so a resent refund never pays out twice
  // `lineId` tells apart two lines of the same item (with and without cheese); not needed when there is only one.
  items: z
    .array(z.object({ productId: z.number().int().positive(), lineId: z.number().int().positive().optional(), quantity: lineQuantity }))
    .min(1)
    .refine((items) => new Set(items.map((i) => `${i.productId}:${i.lineId ?? ''}`)).size === items.length, 'Duplicate line'),
  approverPin: pinSchema.optional(),
  methodId: z.number().int().positive().optional(), // for what a store card did not pay; the store's cash by default
})
type RefundBody = z.infer<typeof refundBody>

// A refund is a new ticket linked to the sale, at the sale's prices; the sale itself never changes.
ticketsRouter.post('/tickets/:id/refund', async (req, res) => {
  const me = authOf(res.locals)
  const { employeeId, businessId, storeId } = me
  const saleId = z.coerce.number().int().positive().parse(req.params.id)
  const body = refundBody.parse(req.body)

  const existing = await findByClientId(pool, storeId, body.clientId)
  if (existing) {
    res.status(200).json(assertSameRefund(existing, saleId, body))
    return
  }
  const approver = await approverFor(me, 'refund', body.approverPin)

  const [status, ticket] = await withTransaction(async (db) => {
    // Locking the sale makes two refunds of it wait for each other, so together they never exceed it.
    const { rows } = await db.query<{
      status: string
      kind: string
      shift_id: number | null
      customer_id: number | null
      points_earned: number
      base_cents: number
    }>(
      // base_cents: what earned the points
      `SELECT t.status, t.kind, t.shift_id, t.customer_id, t.points_earned,
              (t.total_cents - t.added_tax_cents - ${PAID_IN_POINTS})::int AS base_cents FROM tickets t WHERE t.id = $1 AND t.store_id = $2 FOR UPDATE OF t`,
      [saleId, storeId],
    )
    const sale = rows[0]
    if (!sale) throw new HttpError(404, 'ticket_not_found', 'Ticket introuvable')
    if (sale.kind !== 'sale' || sale.status !== 'completed') {
      throw new HttpError(409, 'not_refundable', 'Seule une vente non annulée se rembourse')
    }

    // What is still refundable on each line: sold, minus what earlier refunds already paid back.
    const { rows: lines } = await db.query<{
      id: number
      product_id: number
      name: string
      unit_price_cents: number
      cost_cents: number | null
      sold_by: string
      quantity: number
      paidCents: number
      refundedQuantity: number
      refundedCents: number
      taxes: LineTax[]
    }>(
      `SELECT ti.id, ti.product_id, ti.name, ti.unit_price_cents, ti.cost_cents, p.sold_by, ti.quantity::float AS quantity, ti.line_total_cents AS "paidCents",
              back.quantity AS "refundedQuantity", back.cents AS "refundedCents",
              (SELECT coalesce(json_agg(json_build_object('id', tax_id, 'name', name, 'rate', rate, 'included', included, 'cents', cents)), '[]')
               FROM ticket_item_taxes WHERE line_id = ti.id) AS taxes
       FROM ticket_items ti JOIN products p ON p.id = ti.product_id,
            LATERAL (SELECT coalesce(sum(ri.quantity), 0)::float AS quantity, coalesce(sum(ri.line_total_cents), 0)::int AS cents
                     FROM ticket_items ri JOIN tickets r ON r.id = ri.ticket_id
                     WHERE r.refund_of = $1 AND r.status = 'completed' AND ri.sale_line_id = ti.id) back
       WHERE ti.ticket_id = $1`,
      [saleId],
    )
    let totalCents = 0
    let addedTaxCents = 0
    const back = new Map<number, { line: (typeof lines)[number]; quantity: number; cents: number; taxes: LineTax[] }>()
    for (const item of body.items) {
      const matching = lines.filter((l) => l.product_id === item.productId && (item.lineId === undefined || l.id === item.lineId))
      if (matching.length > 1) throw new HttpError(422, 'line_required', `${matching[0]!.name} est sur plusieurs lignes : dire laquelle`)
      const line = matching[0]
      if (line && back.has(line.id)) throw new HttpError(400, 'invalid_input', 'La même ligne est demandée deux fois')
      const left = line ? line.quantity - line.refundedQuantity : 0
      // Compared in grams (whole thousandths): 0,75 − 0,25 − 0,5 is exactly 0, not 1e-17.
      if (!line || Math.round(item.quantity * 1000) > Math.round(left * 1000)) {
        throw new HttpError(
          422,
          'refund_exceeds_sale',
          `On ne peut pas rembourser plus que vendu (produit ${item.productId}, reste ${Math.round(left * 1000) / 1000})`,
        )
      }
      if (line.sold_by === 'unit' && !Number.isInteger(item.quantity)) {
        throw new HttpError(422, 'quantity_not_whole', `${line.name} se rembourse à l’unité`)
      }
      const cents = refundLineCents(line, item.quantity)
      const taxes = refundTaxes(line.taxes, line, item.quantity)
      back.set(line.id, { line, quantity: item.quantity, cents, taxes })
      addedTaxCents += sumTaxes(taxes, false)
      totalCents += cents + sumTaxes(taxes, false)
    }
    if (totalCents === 0) throw new HttpError(422, 'nothing_to_refund', 'Le client n’a rien payé pour ces articles')

    // What a store card paid goes back to it first, and never more: a refund must not turn the card into cash, nor cash
    // into a balance. Even to a blocked card: the customer finds the money on the replacement.
    const { rows: onCard } = await db.query<{ card_id: number; method_id: number; method_name: string; left_cents: number }>(
      `SELECT p.card_id, p.method_id, p.method_name,
              (p.amount_cents - coalesce((SELECT sum(rp.amount_cents) FROM payments rp JOIN tickets r ON r.id = rp.ticket_id
                                          WHERE r.refund_of = $1 AND rp.card_id IS NOT NULL), 0))::int AS left_cents
       FROM payments p WHERE p.ticket_id = $1 AND p.card_id IS NOT NULL`,
      [saleId],
    )
    // Points first: whole ones, and never more than the sale took.
    const { rows: before } = await db.query<{
      method_id: number | null
      method_name: string
      spent: number
      given: number
      taken: number
      base: number
    }>(
      `SELECT (SELECT method_id FROM payments WHERE ticket_id = $1 AND kind = 'points') AS method_id,
              (SELECT method_name FROM payments WHERE ticket_id = $1 AND kind = 'points') AS method_name,
              (SELECT ${PAID_IN_POINTS} FROM tickets t WHERE t.id = $1)::int AS spent, coalesce(sum(r.in_points), 0)::int AS given,
              coalesce(sum(r.points_earned), 0)::int AS taken, coalesce(sum(r.total_cents - r.added_tax_cents - r.in_points), 0)::int AS base
       FROM (SELECT t.points_earned, t.total_cents, t.added_tax_cents, ${PAID_IN_POINTS} AS in_points FROM tickets t WHERE t.refund_of = $1) r`,
      [saleId],
    )
    const points = before[0]!
    const backPoints = Math.floor(Math.min(totalCents, points.spent - points.given) / POINT_CENTS)
    const pointCents = backPoints * POINT_CENTS
    const keptBase = sale.base_cents - points.base - (totalCents - addedTaxCents - pointCents)
    const takenPoints = sale.points_earned - points.taken - pointsKept(sale.points_earned, keptBase, sale.base_cents)

    const card = onCard[0]
    const cardCents = Math.min(totalCents - pointCents, card?.left_cents ?? 0)
    const restCents = totalCents - pointCents - cardCents
    const paidBack: Array<{ methodId: number; name: string; kind: Method['kind']; amountCents: number; cardId: number | null }> = []
    if (points.method_id && pointCents > 0) {
      paidBack.push({ methodId: points.method_id, name: points.method_name, kind: 'points', amountCents: pointCents, cardId: null })
    }
    if (card && cardCents > 0) {
      paidBack.push({ methodId: card.method_id, name: card.method_name, kind: 'store_card', amountCents: cardCents, cardId: card.card_id })
    }
    if (restCents > 0) {
      const { rows: methods } = await db.query<Method>(
        `SELECT id, name, kind, rounding_step_cents, rounding_rule FROM payment_methods
         WHERE store_id = $1 AND active AND ($2::int IS NULL AND kind = 'cash' OR id = $2) ORDER BY id LIMIT 1`,
        [storeId, body.methodId ?? null],
      )
      const method = methods[0]
      if (!method) throw new HttpError(404, 'payment_method_not_found', 'Moyen de remboursement introuvable')
      if (method.kind === 'mobile') {
        throw new HttpError(422, 'refund_method_unsupported', 'Le remboursement par paiement mobile n’existe pas encore : rendez en espèces')
      }
      if (method.kind === 'points') {
        throw new HttpError(422, 'refund_method_unsupported', 'Les points n’ont pas payé ce montant : rendez-le autrement')
      }
      if (method.kind === 'store_card') {
        throw new HttpError(422, 'refund_method_unsupported', 'La carte du magasin n’a pas payé ce montant : rendez-le autrement')
      }
      // Cash goes back rounded to the coins in circulation, like a sale.
      const amountCents = method.kind === 'cash' ? roundCash(restCents, method.rounding_step_cents, method.rounding_rule) : restCents
      paidBack.push({ methodId: method.id, name: method.name, kind: method.kind, amountCents, cardId: null })
    }
    const roundingCents = paidBack.reduce((sum, p) => sum + p.amountCents, 0) - totalCents

    const shiftId = await returningShift(db, storeId, employeeId, sale.shift_id)
    const { rows: created } = await db.query<{ id: number }>(
      `INSERT INTO tickets (client_id, code, store_id, employee_id, total_cents, rounding_cents, kind, refund_of, shift_id, customer_id, added_tax_cents, approved_by, points_earned)
       VALUES ($1, $2, $3, $4, $5, $6, 'refund', $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        body.clientId,
        newCode(),
        storeId,
        employeeId,
        totalCents,
        roundingCents,
        saleId,
        shiftId,
        sale.customer_id,
        addedTaxCents,
        approver?.id ?? null,
        takenPoints,
      ],
    )
    const refundId = created[0]!.id
    if (sale.customer_id !== null) {
      const move = { kind: 'refund' as const, customerId: sale.customer_id, storeId, employeeId, ticketId: refundId }
      await movePoints(db, { ...move, points: backPoints })
      await movePoints(db, { ...move, points: -takenPoints })
    }
    for (const p of paidBack) {
      await db.query(`INSERT INTO payments (ticket_id, method_id, method_name, kind, amount_cents, card_id) VALUES ($1, $2, $3, $4, $5, $6)`, [
        refundId,
        p.methodId,
        p.name,
        p.kind,
        p.amountCents,
        p.cardId,
      ])
      if (p.cardId) await moveBalance(db, { kind: 'refund', cardId: p.cardId, amountCents: p.amountCents, employeeId, storeId, ticketId: refundId })
    }
    const { rows: made } = await db.query<{ line_id: number } & Component>(
      `SELECT c.line_id, c.component_id AS "componentId", c.quantity::float AS quantity
       FROM ticket_items i JOIN ticket_item_components c ON c.line_id = i.id WHERE i.ticket_id = $1 ORDER BY c.line_id, c.component_id`,
      [saleId],
    )
    const asSold = Map.groupBy(made, (c) => c.line_id) // the recipes of that day
    const returned = [...back.values()].flatMap(({ line, quantity }) => takenBy({ productId: line.product_id, quantity }, asSold.get(line.id)))
    await lockProducts(
      db,
      { businessId, storeId },
      returned.map((r) => r.productId),
    )
    for (const r of returned) await moveStock(db, { storeId, ...r, reason: 'refund', employeeId, ticketId: refundId })
    for (const { line, quantity, cents, taxes } of back.values()) {
      const { rows: written } = await db.query<{ id: number }>(
        `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity, cost_cents, line_total_cents, discount_cents, sale_line_id,
                                   included_tax_cents, added_tax_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          refundId,
          line.product_id,
          line.name,
          line.unit_price_cents,
          quantity,
          line.cost_cents,
          cents,
          Math.max(0, lineTotalCents(line.unit_price_cents, quantity) - cents), // the share of the discount taken back
          line.id,
          sumTaxes(taxes, true),
          sumTaxes(taxes, false),
        ],
      )
      const lineId = written[0]!.id
      await writeLineTaxes(db, lineId, taxes)
      await db.query(
        `INSERT INTO ticket_item_options (line_id, option_id, group_name, name, price_cents)
         SELECT $1, option_id, group_name, name, price_cents FROM ticket_item_options WHERE line_id = $2 ORDER BY id`,
        [lineId, line.id],
      )
    }
    const refund = (await findByClientId(db, storeId, body.clientId))!
    await notify(db, {
      storeId,
      kind: 'refund',
      text: `Remboursement de ${formatHtg(refund.totalCents)}${refund.code ? ` (ticket ${refund.code})` : ''}`,
      minRole: 'manager',
    })
    return [201, refund] as const
  }).catch(async (error) => {
    if (!isDuplicateSale(error)) throw error
    return [200, assertSameRefund((await findByClientId(pool, storeId, body.clientId))!, saleId, body)] as const
  })
  res.status(status).json(ticket)
})

ticketsRouter.get('/reports', async (req, res) => {
  const { employeeId } = authOf(res.locals)
  const { from, to } = reportQuery.parse(req.query)
  if (from > to) throw new HttpError(400, 'invalid_range', 'La date de début doit précéder la date de fin')

  // Dates are calendar days in Haiti, inclusive on both ends.
  // A refund counts against the seller who made the sale, on the day it is paid back.
  const { rows } = await pool.query<{ sold: string; cancelled: string; sales: string; refunds: string; refunded: string; rate: string }>(
    `SELECT
       count(*) FILTER (WHERE t.kind = 'sale' AND t.status = 'completed' AND t.employee_id = $1) AS sold,
       count(*) FILTER (WHERE t.kind = 'sale' AND t.status = 'cancelled' AND t.employee_id = $1) AS cancelled,
       coalesce(sum(t.total_cents - t.added_tax_cents) FILTER (WHERE t.kind = 'sale' AND t.status = 'completed' AND t.employee_id = $1), 0) AS sales,
       count(*) FILTER (WHERE t.kind = 'refund' AND t.status = 'completed' AND s.employee_id = $1) AS refunds,
       coalesce(sum(t.total_cents - t.added_tax_cents) FILTER (WHERE t.kind = 'refund' AND t.status = 'completed' AND s.employee_id = $1), 0) AS refunded,
       (SELECT commission_rate FROM employees WHERE id = $1) AS rate
     FROM tickets t LEFT JOIN tickets s ON s.id = t.refund_of
     WHERE (t.employee_id = $1 OR s.employee_id = $1)
       AND t.created_at >= ($2::date)::timestamp AT TIME ZONE $4
       AND t.created_at <  ($3::date + 1)::timestamp AT TIME ZONE $4`,
    [employeeId, from, to, TIMEZONE],
  )
  const row = rows[0]!
  const refundedCents = Number(row.refunded)
  // ponytail: refunds of an earlier period can make the net (and the commission) negative: that is a claw-back.
  const report = computeReport(
    { soldCount: Number(row.sold), cancelledCount: Number(row.cancelled), totalCents: Number(row.sales) - refundedCents },
    Number(row.rate),
  )
  res.json({ from, to, refundCount: Number(row.refunds), refundedCents, ...report })
})
