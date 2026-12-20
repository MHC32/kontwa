import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { averageCostCents, spreadCosts } from '../cost.js'
import { cell, money, sendCsv } from '../csv.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { phoneSchema } from '../phone.js'
import { assertCountable, lockProducts, moveStock, noteSchema, ownedEverywhere, quantitySchema } from '../stock.js'

// Buying: suppliers belong to the business, an order to the shop that will receive the goods.
export const purchasesRouter = Router()

const id = z.coerce.number().int().positive()

// --- Suppliers

const supplierBody = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z
    .literal('')
    .transform(() => null)
    .or(phoneSchema)
    .nullable(),
  note: z.string().trim().max(200).default(''),
})
const supplierNotFound = () => new HttpError(404, 'supplier_not_found', 'Fournisseur introuvable')
const supplierConflict = wordConflict({ suppliers_name_key: ['supplier_exists', 'Un fournisseur porte déjà ce nom, peut-être archivé'] })

purchasesRouter.get('/suppliers', requireRole('manager'), async (_req, res) => {
  const { businessId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT f.id, f.name, f.phone, f.note, f.archived_at IS NOT NULL AS archived,
            (SELECT count(*)::int FROM purchase_orders o WHERE o.supplier_id = f.id AND o.status = 'ordered') AS "openCount",
            (SELECT coalesce(sum(i.packs::bigint * i.pack_cost_cents), 0)::float FROM purchase_receipt_items i
             JOIN purchase_receipts r ON r.id = i.receipt_id JOIN purchase_orders o ON o.id = r.order_id WHERE o.supplier_id = f.id) AS "boughtCents",
            (SELECT max(r.created_at) FROM purchase_receipts r JOIN purchase_orders o ON o.id = r.order_id WHERE o.supplier_id = f.id) AS "lastDeliveryAt"
     FROM suppliers f WHERE f.business_id = $1 ORDER BY lower(f.name)`,
    [businessId],
  )
  res.json({ suppliers: rows })
})

purchasesRouter.post('/suppliers', requireRight('stock'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { name, phone, note } = supplierBody.parse(req.body)
  const { rows } = await pool
    .query('INSERT INTO suppliers (business_id, name, phone, note) VALUES ($1, $2, $3, $4) RETURNING id', [businessId, name, phone, note || null])
    .catch(supplierConflict)
  res.status(201).json(rows[0])
})

purchasesRouter.put('/suppliers/:id', requireRight('stock'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { name, phone, note } = supplierBody.parse(req.body)
  const { rowCount } = await pool
    .query('UPDATE suppliers SET name = $3, phone = $4, note = $5 WHERE id = $1 AND business_id = $2', [
      id.parse(req.params.id),
      businessId,
      name,
      phone,
      note || null,
    ])
    .catch(supplierConflict)
  if (!rowCount) throw supplierNotFound()
  res.status(204).end()
})

// Never deleted: past orders name them.
purchasesRouter.put('/suppliers/:id/archived', requireRight('stock'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { archived } = z.object({ archived: z.boolean() }).parse(req.body)
  const { rowCount } = await pool.query(
    'UPDATE suppliers SET archived_at = CASE WHEN $3::boolean THEN coalesce(archived_at, now()) END WHERE id = $1 AND business_id = $2',
    [id.parse(req.params.id), businessId, archived],
  )
  if (!rowCount) throw supplierNotFound()
  res.status(204).end()
})

// What this supplier has already delivered or been asked for, with the last case and price. Nobody types "24 bottles" twice.
purchasesRouter.get('/suppliers/:id/items', requireRole('manager'), async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT p.id AS "productId", p.name, p.sold_by AS "soldBy", p.photo_id AS "photoId", sp.stock::float AS stock, sp.low_stock_at::float AS "lowStockAt",
            last.pack_size::float AS "packSize", last.pack_cost_cents AS "packCostCents",
            -- Enough to climb back to the ideal quantity (twice the alert level when none is set), in whole cases.
            CASE WHEN sp.stock <= coalesce(sp.low_stock_at, 0)
              THEN greatest(1, ceil((coalesce(sp.ideal_stock, 2 * sp.low_stock_at, 0) - sp.stock) / last.pack_size))::int ELSE 0 END AS "suggestedPacks"
     FROM (SELECT DISTINCT ON (i.product_id) i.product_id, i.pack_size, i.pack_cost_cents
           FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.order_id JOIN suppliers f ON f.id = o.supplier_id
           WHERE f.id = $1 AND f.business_id = $2 AND o.status <> 'cancelled' ORDER BY i.product_id, o.id DESC) last
     JOIN products p ON p.id = last.product_id JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $3
     WHERE p.archived_at IS NULL AND p.track_stock AND sp.available ORDER BY p.name`,
    [id.parse(req.params.id), businessId, storeId],
  )
  res.json({ items: rows })
})

// --- Orders

const line = {
  productId: z.number().int().positive(),
  packs: z.number().int().positive().max(100_000),
  packCostCents: z.number().int().nonnegative().max(1_000_000_000),
}
const noDuplicate = (items: Array<{ productId: number }>) => new Set(items.map((i) => i.productId)).size === items.length
const orderBody = z.object({
  clientId: z.uuid(),
  supplierId: z.number().int().positive(),
  note: noteSchema,
  expectedOn: z.iso.date().nullable().default(null),
  items: z
    .array(z.object({ ...line, packSize: quantitySchema.positive() }))
    .min(1)
    .max(200)
    .refine(noDuplicate, 'Duplicate product'),
})
type OrderBody = z.infer<typeof orderBody>

const orderNotFound = () => new HttpError(404, 'order_not_found', 'Commande introuvable')

/** How many cases of a line ($order, $product) have arrived so far. */
const RECEIVED = `(SELECT coalesce(sum(ri.packs), 0) FROM purchase_receipt_items ri JOIN purchase_receipts r ON r.id = ri.receipt_id
                   WHERE r.order_id = i.order_id AND ri.product_id = i.product_id)`
const ORDER = `o.id, o.status, o.note, o.expected_on::text AS "expectedOn", o.created_at AS "createdAt", o.ordered_at AS "orderedAt", o.closed_at AS "closedAt",
  f.id AS "supplierId", f.name AS "supplierName", f.phone AS "supplierPhone", e.full_name AS "createdBy",
  (SELECT count(*)::int FROM purchase_order_items i WHERE i.order_id = o.id) AS "itemCount",
  (SELECT coalesce(sum(i.packs::bigint * i.pack_cost_cents), 0)::float FROM purchase_order_items i WHERE i.order_id = o.id) AS "totalCents",
  EXISTS (SELECT 1 FROM purchase_receipts r WHERE r.order_id = o.id) AS "partlyReceived"`
const ORDER_FROM = 'purchase_orders o JOIN suppliers f ON f.id = o.supplier_id JOIN employees e ON e.id = o.created_by'

// ponytail: the latest 100; add pages when a shop gets there.
purchasesRouter.get('/purchase-orders', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${ORDER} FROM ${ORDER_FROM} WHERE o.store_id = $1 ORDER BY (o.status IN ('draft', 'ordered')) DESC, o.id DESC LIMIT 100`,
    [storeId],
  )
  res.json({ orders: rows })
})

purchasesRouter.get('/purchase-orders/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${ORDER},
            (SELECT json_agg(json_build_object('productId', p.id, 'name', p.name, 'soldBy', p.sold_by, 'photoId', p.photo_id, 'packs', i.packs,
                                               'packSize', i.pack_size::float, 'packCostCents', i.pack_cost_cents, 'receivedPacks', ${RECEIVED}) ORDER BY p.name)
             FROM purchase_order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = o.id) AS items,
            (SELECT coalesce(json_agg(json_build_object('id', r.id, 'createdAt', r.created_at, 'createdBy', w.full_name, 'totalCents',
                                               (SELECT sum(ri.packs::bigint * ri.pack_cost_cents)::float FROM purchase_receipt_items ri WHERE ri.receipt_id = r.id),
                                               'costs', (SELECT coalesce(json_agg(json_build_object('label', k.label, 'amountCents', k.amount_cents) ORDER BY k.id), '[]')
                                                         FROM purchase_receipt_costs k WHERE k.receipt_id = r.id)) ORDER BY r.id), '[]')
             FROM purchase_receipts r JOIN employees w ON w.id = r.created_by WHERE r.order_id = o.id) AS receipts
     FROM ${ORDER_FROM} WHERE o.id = $2 AND o.store_id = $1`,
    [storeId, id.parse(req.params.id)],
  )
  if (!rows[0]) throw orderNotFound()
  res.json(rows[0])
})

// The order as a spreadsheet, for a supplier who works with files.
purchasesRouter.get('/purchase-orders/:id/export', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const orderId = id.parse(req.params.id)
  const { rows } = await pool.query(
    `SELECT p.name, p.sku, p.barcode, i.packs, i.pack_size::float AS size, i.pack_cost_cents AS cost
     FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id
     WHERE o.id = $2 AND o.store_id = $1 ORDER BY p.name`,
    [storeId, orderId],
  )
  if (!rows.length) throw orderNotFound() // an order always has a line
  const quantity = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')
  sendCsv(
    res,
    `commande-${orderId}.csv`,
    ['Article', 'Référence', 'Code-barres', 'Cartons', 'Par carton', 'Quantité', 'Prix du carton HTG', 'Total HTG'],
    rows.map((r) => [
      cell(r.name),
      cell(r.sku ?? ''),
      cell(r.barcode ?? ''),
      String(r.packs),
      quantity(r.size),
      quantity(r.packs * r.size),
      money(r.cost),
      money(r.packs * r.cost),
    ]),
  )
})

/** Checks and writes the lines of a draft. */
async function writeLines(db: pg.PoolClient, me: { businessId: number; storeId: number }, orderId: number, body: OrderBody) {
  const { rowCount } = await db.query('SELECT 1 FROM suppliers WHERE id = $1 AND business_id = $2 AND archived_at IS NULL', [
    body.supplierId,
    me.businessId,
  ])
  if (!rowCount) throw new HttpError(422, 'supplier_not_found', 'Choisissez un fournisseur')
  const shelf = await lockProducts(
    db,
    me,
    body.items.map((i) => i.productId),
  )
  for (const i of body.items) {
    assertCountable(shelf.get(i.productId), i.packSize)
    await db.query('INSERT INTO purchase_order_items (order_id, product_id, packs, pack_size, pack_cost_cents) VALUES ($1, $2, $3, $4, $5)', [
      orderId,
      i.productId,
      i.packs,
      i.packSize,
      i.packCostCents,
    ])
  }
}

purchasesRouter.post('/purchase-orders', requireRight('stock'), async (req, res) => {
  const me = authOf(res.locals)
  const body = orderBody.parse(req.body)
  const orderId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO purchase_orders (store_id, supplier_id, client_id, note, expected_on, created_by)
       SELECT $1, f.id, $3, $4, $5, $6 FROM suppliers f WHERE f.id = $2 AND f.business_id = $7 ON CONFLICT (client_id) DO NOTHING RETURNING id`,
      [me.storeId, body.supplierId, body.clientId, body.note || null, body.expectedOn, me.employeeId, me.businessId],
    )
    if (rows[0]) await writeLines(db, me, rows[0].id, body)
    return rows[0]?.id
  })
  if (orderId) {
    res.status(201).json({ id: orderId })
    return
  }
  const { rows } = await pool.query('SELECT id FROM purchase_orders WHERE client_id = $1 AND store_id = $2', [body.clientId, me.storeId])
  if (!rows[0]) throw new HttpError(422, 'supplier_not_found', 'Choisissez un fournisseur')
  res.json(rows[0])
})

/** Reads an order and holds it until the end of the transaction, so two people never close or receive it at the same time. */
async function lockOrder(db: pg.PoolClient, orderId: number, storeId: number, allowed: string[]) {
  const { rows } = await db.query<{ status: string }>('SELECT status FROM purchase_orders WHERE id = $1 AND store_id = $2 FOR UPDATE', [
    orderId,
    storeId,
  ])
  if (!rows[0]) throw orderNotFound()
  if (!allowed.includes(rows[0].status))
    throw new HttpError(409, 'order_status', 'Cette commande a déjà changé : rouvrez-la pour voir où elle en est')
}

// Only a draft changes: once the supplier has it, both sides must be reading the same order.
purchasesRouter.put('/purchase-orders/:id', requireRight('stock'), async (req, res) => {
  const me = authOf(res.locals)
  const orderId = id.parse(req.params.id)
  const body = orderBody.parse(req.body)
  await withTransaction(async (db) => {
    await lockOrder(db, orderId, me.storeId, ['draft'])
    await db.query('DELETE FROM purchase_order_items WHERE order_id = $1', [orderId])
    await writeLines(db, me, orderId, body)
    await db.query('UPDATE purchase_orders SET supplier_id = $2, note = $3, expected_on = $4 WHERE id = $1', [
      orderId,
      body.supplierId,
      body.note || null,
      body.expectedOn,
    ])
  })
  res.json({ id: orderId })
})

purchasesRouter.post('/purchase-orders/:id/order', requireRight('stock'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const orderId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    await lockOrder(db, orderId, storeId, ['draft'])
    await db.query(`UPDATE purchase_orders SET status = 'ordered', ordered_at = now() WHERE id = $1`, [orderId])
  })
  res.status(204).end()
})

const receiptBody = z.object({
  clientId: z.uuid(),
  items: z.array(z.object(line)).min(1).max(200).refine(noDuplicate, 'Duplicate product'),
  costs: z
    .array(z.object({ label: z.string().trim().min(1).max(40), amountCents: z.number().int().positive().max(1_000_000_000) }))
    .max(10)
    .default([]),
})

// A delivery: the stock goes up, the cost of each item becomes the average, and the order closes once everything is there.
purchasesRouter.post('/purchase-orders/:id/receive', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const orderId = id.parse(req.params.id)
  const { clientId, items, costs } = receiptBody.parse(req.body)
  await withTransaction(async (db) => {
    await lockOrder(db, orderId, storeId, ['ordered', 'closed'])
    // The same delivery sent twice: the order is locked, so the first one is already written.
    const { rows: known } = await db.query<{ order_id: number }>('SELECT order_id FROM purchase_receipts WHERE client_id = $1', [clientId])
    if (known[0]?.order_id === orderId) return
    if (known[0]) throw new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
    await lockOrder(db, orderId, storeId, ['ordered'])

    const { rows } = await db.query<{ product_id: number; pack_size: number; left: number }>(
      `SELECT i.product_id, i.pack_size::float AS pack_size, (i.packs - ${RECEIVED})::int AS left FROM purchase_order_items i WHERE i.order_id = $1`,
      [orderId],
    )
    const ordered = new Map(rows.map((r) => [r.product_id, r]))
    // `update`: the cost of an item is shared by the shops, and two deliveries must not average over the same stock.
    const shelf = await lockProducts(
      db,
      { businessId, storeId },
      items.map((i) => i.productId),
      'update',
    )
    const { rows: receipt } = await db.query<{ id: number }>(
      'INSERT INTO purchase_receipts (order_id, client_id, created_by) VALUES ($1, $2, $3) RETURNING id',
      [orderId, clientId, employeeId],
    )
    const receiptId = receipt[0]!.id
    const before = await ownedEverywhere(
      db,
      items.map((i) => i.productId),
    )
    for (const c of costs) {
      await db.query('INSERT INTO purchase_receipt_costs (receipt_id, label, amount_cents) VALUES ($1, $2, $3)', [receiptId, c.label, c.amountCents])
    }
    const extra = spreadCosts(
      items.map((i) => ({ totalCents: i.packs * i.packCostCents, quantity: i.packs * (ordered.get(i.productId)?.pack_size ?? 0) })),
      costs.reduce((sum, c) => sum + c.amountCents, 0),
    )
    for (const [n, i] of items.entries()) {
      const line = ordered.get(i.productId)
      if (!line) throw new HttpError(422, 'not_ordered', 'Cet article n’est pas sur la commande')
      const item = assertCountable(shelf.get(i.productId), line.pack_size)
      if (i.packs > line.left) throw new HttpError(422, 'received_too_many', `${item.name} : il n’en reste que ${line.left} à recevoir`)
      const quantity = Math.round(i.packs * line.pack_size * 1000) / 1000
      await db.query('INSERT INTO purchase_receipt_items (receipt_id, product_id, packs, pack_size, pack_cost_cents) VALUES ($1, $2, $3, $4, $5)', [
        receiptId,
        i.productId,
        i.packs,
        line.pack_size,
        i.packCostCents,
      ])
      const cost = averageCostCents(
        { quantity: before.get(i.productId) ?? 0, costCents: item.costCents },
        { quantity, totalCents: i.packs * i.packCostCents + extra[n]! },
      )
      await db.query('UPDATE products SET cost_cents = $2 WHERE id = $1', [i.productId, cost])
      await moveStock(db, { storeId, productId: i.productId, quantity, reason: 'receipt', employeeId, receiptId })
    }
    await db.query(
      `UPDATE purchase_orders o SET status = 'closed', closed_at = now()
       WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.order_id = o.id AND i.packs > ${RECEIVED})`,
      [orderId],
    )
  })
  res.status(204).end()
})

// The rest will never come: what arrived stays, nothing more is expected.
purchasesRouter.post('/purchase-orders/:id/close', requireRight('stock'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const orderId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    await lockOrder(db, orderId, storeId, ['draft', 'ordered'])
    await db.query(
      `UPDATE purchase_orders o SET closed_at = now(),
              status = CASE WHEN EXISTS (SELECT 1 FROM purchase_receipts r WHERE r.order_id = o.id) THEN 'closed' ELSE 'cancelled' END WHERE id = $1`,
      [orderId],
    )
  })
  res.status(204).end()
})
