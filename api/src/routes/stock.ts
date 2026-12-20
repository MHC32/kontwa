import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { authOf, requireRight, requireRole } from '../auth.js'
import { lockWithParts, recipeCost, times } from '../components.js'
import { averageCostCents } from '../cost.js'
import { cell, sendCsv } from '../csv.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError, wordConflict } from '../http.js'
import { periodDays, TIMEZONE } from '../period.js'
import { assertCountable, lockProducts, moveStock, noteSchema, ownedEverywhere, quantitySchema, type StockReason } from '../stock.js'

// Everything that explains or corrects a stock: the journal, the transfers between shops, the counts.
export const stockRouter = Router()

const id = z.coerce.number().int().positive()
const paging = { page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) }

const movementsQuery = z.object({
  productId: id.optional(),
  reason: z.enum(['sale', 'refund', 'receipt', 'loss', 'count', 'transfer', 'production']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  ...paging,
})
/** What the screen calls one thing can be several reasons. */
const REASONS = {
  sale: ['sale'],
  refund: ['refund', 'cancel'],
  receipt: ['receipt', 'initial'],
  loss: ['loss', 'breakage'],
  count: ['count'],
  production: ['production'],
  transfer: ['transfer_out', 'transfer_in', 'transfer_cancel'],
}

type Filters = Omit<z.infer<typeof movementsQuery>, 'page' | 'limit'>

/** The journal of one shop as asked for: the text of the condition, and what goes in it. */
function journal(storeId: number, { productId, reason, from, to }: Filters) {
  if ((from === undefined) !== (to === undefined)) throw new HttpError(400, 'invalid_range', 'Donnez la date de début et la date de fin')
  if (from && to) periodDays(from, to)
  return {
    where: `m.store_id = $1 AND ($2::int IS NULL OR m.product_id = $2) AND ($3::text[] IS NULL OR m.reason = ANY($3))
       AND ($4::date IS NULL OR m.created_at >= $4::date::timestamp AT TIME ZONE '${TIMEZONE}')
       AND ($5::date IS NULL OR m.created_at < ($5::date + 1)::timestamp AT TIME ZONE '${TIMEZONE}')`,
    params: [storeId, productId ?? null, reason ? REASONS[reason] : null, from ?? null, to ?? null],
  }
}
const MOVE = `m.id, m.product_id AS "productId", p.name, p.sold_by AS "soldBy", p.photo_id AS "photoId", m.quantity::float AS quantity,
              m.stock_after::float AS "stockAfter", m.reason, m.note, e.full_name AS "employeeName", m.created_at AS "createdAt",
              to_char(m.created_at AT TIME ZONE '${TIMEZONE}', 'YYYY-MM-DD') AS day,
              to_char(m.created_at AT TIME ZONE '${TIMEZONE}', 'HH24:MI') AS hour,
              m.ticket_id AS "ticketId", m.transfer_id AS "transferId", m.count_id AS "countId",
              r.order_id AS "orderId", f.name AS "supplierName",
              (SELECT s.name FROM stock_transfers t JOIN stores s ON s.id = CASE WHEN t.from_store_id = m.store_id THEN t.to_store_id ELSE t.from_store_id END
               WHERE t.id = m.transfer_id) AS "otherStore"
       FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN employees e ON e.id = m.employee_id
       LEFT JOIN purchase_receipts r ON r.id = m.receipt_id LEFT JOIN purchase_orders o ON o.id = r.order_id LEFT JOIN suppliers f ON f.id = o.supplier_id`

stockRouter.get('/stock/movements', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { page, limit, ...filters } = movementsQuery.parse(req.query)
  const { where, params } = journal(storeId, filters)
  const [movements, total, product] = await Promise.all([
    pool.query(`SELECT ${MOVE} WHERE ${where} ORDER BY m.id DESC LIMIT $6 OFFSET $7`, [...params, limit, (page - 1) * limit]),
    pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM stock_movements m WHERE ${where}`, params),
    filters.productId
      ? pool.query('SELECT p.name FROM products p JOIN store_products sp ON sp.product_id = p.id WHERE p.id = $1 AND sp.store_id = $2', [
          filters.productId,
          storeId,
        ])
      : null,
  ])
  res.json({ movements: movements.rows, total: total.rows[0]!.count, productName: product?.rows[0]?.name ?? null })
})

const WORDS: Record<StockReason, string> = {
  initial: 'Stock de départ',
  sale: 'Vente',
  refund: 'Remboursement',
  cancel: 'Vente annulée',
  receipt: 'Livraison',
  loss: 'Perte',
  breakage: 'Casse',
  count: 'Inventaire',
  production: 'Production',
  transfer_out: 'Transfert envoyé',
  transfer_in: 'Transfert reçu',
  transfer_cancel: 'Transfert annulé',
}

// ponytail: the latest 20 000; a stream if a shop ever needs more in one file.
stockRouter.get('/stock/movements.csv', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { where, params } = journal(storeId, movementsQuery.parse(req.query))
  const { rows } = await pool.query(`SELECT ${MOVE} WHERE ${where} ORDER BY m.id DESC LIMIT 20000`, params)
  const quantity = (n: number) => String(n).replace('.', ',')
  sendCsv(
    res,
    'mouvements-de-stock.csv',
    ['Date', 'Heure', 'Article', 'Raison', 'Quantité', 'Reste', 'Employé', 'Fournisseur ou magasin', 'Note'],
    rows.map((m) => [
      m.day,
      m.hour,
      cell(m.name),
      WORDS[m.reason as StockReason],
      quantity(m.quantity),
      quantity(m.stockAfter),
      cell(m.employeeName ?? ''),
      cell(m.supplierName ?? m.otherStore ?? ''),
      cell(m.note ?? ''),
    ]),
  )
})

// --- Making ahead: the components leave the shelf now, the finished item arrives on it

const productionBody = z.object({
  clientId: z.uuid(),
  productId: z.number().int().positive(),
  quantity: z.number().int().positive().max(100_000),
  undo: z.boolean().default(false), // taken apart again: what was made goes, its components come back
})

// Never refused for lack of flour: the cakes are already there. The stock below zero shows that a shelf must be counted.
stockRouter.post('/stock/productions', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const { clientId, productId, quantity, undo } = productionBody.parse(req.body)
  const stock = await withTransaction(async (db) => {
    const { byId, recipes } = await lockWithParts(db, { businessId, storeId }, [productId], true)
    const made = byId.get(productId)
    if (!made) throw new HttpError(404, 'product_not_found', 'Article introuvable')
    // The item is locked: a second copy of the same form arrives here only once the first is written.
    const { rowCount } = await db.query('SELECT 1 FROM stock_movements WHERE client_id = $1 AND product_id = $2 AND store_id = $3', [
      clientId,
      productId,
      storeId,
    ])
    if (rowCount) return made.stock
    const recipe = recipes.get(productId)
    if (!recipe) throw new HttpError(422, 'not_made_ahead', `${made.name} n’est pas un article préparé d’avance`)
    if (undo && made.stock < quantity) throw new HttpError(422, 'stock_insufficient', `${made.name} : il n’en reste que ${made.stock}`)
    const cost = recipeCost(recipe, byId)
    if (!undo && cost !== null) {
      const before = { quantity: (await ownedEverywhere(db, [productId])).get(productId) ?? 0, costCents: made.costCents }
      await db.query('UPDATE products SET cost_cents = $2 WHERE id = $1', [
        productId,
        averageCostCents(before, { quantity, totalCents: cost * quantity }),
      ])
    }
    const sign = undo ? -1 : 1
    const move = { storeId, reason: 'production' as const, employeeId, clientId }
    for (const c of recipe) {
      await moveStock(db, { ...move, productId: c.componentId, quantity: -sign * times(c.quantity, quantity), note: `${quantity} × ${made.name}` })
    }
    return moveStock(db, { ...move, productId, quantity: sign * quantity, note: undo ? 'Défait' : null })
  })
  res.json({ stock })
})

// What the shelves are worth, bought and sold. A negative stock is worth nothing; items without a cost are counted apart.
stockRouter.get('/stock/value', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT coalesce(sum(round(greatest(sp.stock, 0) * p.cost_cents)), 0)::float AS "costCents",
            coalesce(sum(round(greatest(sp.stock, 0) * coalesce(sp.price_cents, p.price_cents))) FILTER (WHERE p.cost_cents IS NOT NULL), 0)::float AS "retailCents",
            (count(*) FILTER (WHERE p.cost_cents IS NULL AND sp.stock > 0))::int AS "uncostedCount",
            (SELECT count(*)::int FROM stock_transfers WHERE to_store_id = $1 AND status = 'sent') AS "toReceiveCount"
     FROM store_products sp JOIN products p ON p.id = sp.product_id WHERE sp.store_id = $1 AND p.track_stock AND p.archived_at IS NULL`,
    [storeId],
  )
  res.json(rows[0])
})

// --- Transfers between the shops of one owner

const transferBody = z.object({
  clientId: z.uuid(),
  toStoreId: z.number().int().positive(),
  note: noteSchema,
  items: z
    .array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema.positive() }))
    .min(1)
    .max(200)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, 'Duplicate product'),
})

const TRANSFER = `t.id, t.status, t.note, t.created_at AS "createdAt", t.closed_at AS "closedAt",
  json_build_object('id', f.id, 'name', f.name, 'logoId', f.logo_id) AS "from", json_build_object('id', d.id, 'name', d.name, 'logoId', d.logo_id) AS "to",
  c.full_name AS "createdBy", x.full_name AS "closedBy"`
const TRANSFER_FROM = `stock_transfers t JOIN stores f ON f.id = t.from_store_id JOIN stores d ON d.id = t.to_store_id
  JOIN employees c ON c.id = t.created_by LEFT JOIN employees x ON x.id = t.closed_by`
const transferNotFound = () => new HttpError(404, 'transfer_not_found', 'Transfert introuvable')

/** Every other shop of the business, even one the sender does not work in: goods can be sent there all the same. */
stockRouter.get('/stock/destinations', requireRole('manager'), async (_req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  const { rows } = await pool.query('SELECT id, name FROM stores WHERE business_id = $1 AND id <> $2 ORDER BY id', [businessId, storeId])
  res.json({ stores: rows })
})

// ponytail: the latest 100; add pages when a shop gets there.
stockRouter.get('/stock/transfers', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${TRANSFER}, (SELECT count(*)::int FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS "itemCount"
     FROM ${TRANSFER_FROM} WHERE $1 IN (t.from_store_id, t.to_store_id) ORDER BY (t.status = 'sent') DESC, t.id DESC LIMIT 100`,
    [storeId],
  )
  res.json({ transfers: rows })
})

stockRouter.get('/stock/transfers/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${TRANSFER}, (SELECT json_agg(json_build_object('productId', p.id, 'name', p.name, 'soldBy', p.sold_by, 'photoId', p.photo_id,
                                                            'quantity', i.quantity::float) ORDER BY p.name)
                          FROM stock_transfer_items i JOIN products p ON p.id = i.product_id WHERE i.transfer_id = t.id) AS items
     FROM ${TRANSFER_FROM} WHERE t.id = $2 AND $1 IN (t.from_store_id, t.to_store_id)`,
    [storeId, id.parse(req.params.id)],
  )
  if (!rows[0]) throw transferNotFound()
  res.json(rows[0])
})

stockRouter.post('/stock/transfers', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const { clientId, toStoreId, note, items } = transferBody.parse(req.body)
  const again = () => pool.query<{ id: number }>('SELECT id FROM stock_transfers WHERE client_id = $1 AND from_store_id = $2', [clientId, storeId])
  const transferId = await withTransaction(async (db) => {
    const { rowCount } = await db.query('SELECT 1 FROM stores WHERE id = $1 AND business_id = $2 AND id <> $3', [toStoreId, businessId, storeId])
    if (!rowCount) throw new HttpError(422, 'destination_invalid', 'Choisissez un autre de vos magasins')
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO stock_transfers (client_id, from_store_id, to_store_id, note, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (client_id) DO NOTHING RETURNING id`,
      [clientId, storeId, toStoreId, note || null, employeeId],
    )
    const created = rows[0]?.id
    if (!created) return null
    const shelf = await lockProducts(
      db,
      { businessId, storeId },
      items.map((i) => i.productId),
    )
    for (const { productId, quantity } of items) {
      const item = assertCountable(shelf.get(productId), quantity)
      // The till may sell what the computer does not see; a van is only loaded with what is there.
      if (item.stock < quantity)
        throw new HttpError(422, 'stock_insufficient', `${item.name} : il n’en reste que ${item.stock}. Comptez le rayon d’abord.`)
      await db.query('INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES ($1, $2, $3)', [created, productId, quantity])
      await moveStock(db, { storeId, productId, quantity: -quantity, reason: 'transfer_out', employeeId, note, transferId: created })
    }
    return created
  })
  if (transferId) res.status(201).json({ id: transferId })
  else {
    const first = (await again()).rows[0]
    if (!first) throw new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
    res.json(first)
  }
})

/** Receiving happens in the shop that gets the goods, cancelling in the one that sent them. Once, whoever clicks first. */
async function closeTransfer(
  transferId: number,
  me: { businessId: number; storeId: number; employeeId: number },
  outcome: 'received' | 'cancelled',
): Promise<void> {
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ status: string }>(
      `SELECT status FROM stock_transfers WHERE id = $1 AND ${outcome === 'received' ? 'to_store_id' : 'from_store_id'} = $2 FOR UPDATE`,
      [transferId, me.storeId],
    )
    if (!rows[0]) throw transferNotFound()
    if (rows[0].status !== 'sent') throw new HttpError(409, 'transfer_closed', 'Ce transfert est déjà terminé')
    const { rows: items } = await db.query<{ product_id: number; quantity: number }>(
      'SELECT product_id, quantity::float AS quantity FROM stock_transfer_items WHERE transfer_id = $1 ORDER BY product_id',
      [transferId],
    )
    await lockProducts(
      db,
      me,
      items.map((i) => i.product_id),
    )
    const reason = outcome === 'received' ? 'transfer_in' : 'transfer_cancel'
    for (const i of items) await moveStock(db, { ...me, productId: i.product_id, quantity: i.quantity, reason, transferId })
    await db.query('UPDATE stock_transfers SET status = $2, closed_by = $3, closed_at = now() WHERE id = $1', [transferId, outcome, me.employeeId])
  })
}

// ponytail: everything sent is received; what broke on the way is declared as a breakage by the shop that receives.
stockRouter.post('/stock/transfers/:id/receive', requireRight('stock'), async (req, res) => {
  await closeTransfer(id.parse(req.params.id), authOf(res.locals), 'received')
  res.status(204).end()
})
stockRouter.post('/stock/transfers/:id/cancel', requireRight('stock'), async (req, res) => {
  await closeTransfer(id.parse(req.params.id), authOf(res.locals), 'cancelled')
  res.status(204).end()
})

// --- Counting the shelves

const countNotFound = () => new HttpError(404, 'count_not_found', 'Inventaire introuvable')
const countConflict = wordConflict({ stock_counts_one_open_key: ['count_open', 'Un inventaire est déjà en cours : terminez-le d’abord'] })

/** The gap of a counted line, and what it is worth at cost. */
const GAPS = `(SELECT json_build_object('counted', count(i.counted), 'total', count(*), 'gaps', count(*) FILTER (WHERE i.counted <> i.expected),
                 'gapCents', coalesce(sum(round((i.counted - i.expected) * p.cost_cents)), 0)::float)
               FROM stock_count_items i JOIN products p ON p.id = i.product_id WHERE i.count_id = k.id)`
const COUNT = `k.id, k.label, k.status, k.created_at AS "createdAt", k.closed_at AS "closedAt", c.full_name AS "createdBy", ${GAPS} AS progress`

stockRouter.get('/stock/counts', requireRole('manager'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${COUNT} FROM stock_counts k JOIN employees c ON c.id = k.created_by WHERE k.store_id = $1 ORDER BY k.id DESC LIMIT 100`,
    [storeId],
  )
  res.json({ counts: rows })
})

stockRouter.get('/stock/counts/:id', requireRole('manager'), async (req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT ${COUNT},
            (SELECT json_agg(json_build_object('productId', p.id, 'name', p.name, 'soldBy', p.sold_by, 'photoId', p.photo_id, 'categoryName', g.name,
                                               'stock', sp.stock::float, 'expected', i.expected::float, 'counted', i.counted::float)
                             ORDER BY g.id NULLS LAST, p.name)
             FROM stock_count_items i JOIN products p ON p.id = i.product_id JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = k.store_id
             LEFT JOIN categories g ON g.id = p.category_id WHERE i.count_id = k.id) AS items
     FROM stock_counts k JOIN employees c ON c.id = k.created_by WHERE k.id = $2 AND k.store_id = $1`,
    [storeId, id.parse(req.params.id)],
  )
  if (!rows[0]) throw countNotFound()
  res.json(rows[0])
})

const countBody = z
  .object({ categoryId: z.number().int().positive().nullable().default(null), supplierId: z.number().int().positive().nullable().default(null) })
  .refine((body) => !body.categoryId || !body.supplierId, 'A category or a supplier, not both')

// The whole shop, one category, or what one supplier delivers (its van is at the door). The list of items is fixed here: an item created later is not "missing".
stockRouter.post('/stock/counts', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const { categoryId, supplierId } = countBody.parse(req.body)
  const countId = await withTransaction(async (db) => {
    const { rows: category } = await db.query<{ name: string }>('SELECT name FROM categories WHERE id = $1 AND business_id = $2', [
      categoryId,
      businessId,
    ])
    if (categoryId && !category[0]) throw new HttpError(422, 'category_not_found', 'Cette catégorie n’existe plus')
    const { rows: supplier } = await db.query<{ name: string }>('SELECT name FROM suppliers WHERE id = $1 AND business_id = $2', [
      supplierId,
      businessId,
    ])
    if (supplierId && !supplier[0]) throw new HttpError(422, 'supplier_not_found', 'Ce fournisseur n’existe plus')
    const { rows } = await db.query<{ id: number }>(
      'INSERT INTO stock_counts (store_id, category_id, label, created_by) VALUES ($1, $2, $3, $4) RETURNING id',
      [storeId, categoryId, category[0]?.name ?? supplier[0]?.name ?? 'Tout le magasin', employeeId],
    )
    const created = rows[0]!.id
    const { rowCount } = await db.query(
      `INSERT INTO stock_count_items (count_id, product_id)
       SELECT $1, p.id FROM products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $2
       WHERE p.track_stock AND p.archived_at IS NULL AND (sp.available OR sp.stock <> 0) AND ($3::int IS NULL OR p.category_id = $3)
         AND ($4::int IS NULL OR p.id IN (SELECT i.product_id FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.order_id
                                          WHERE o.supplier_id = $4 AND o.status <> 'cancelled'))`,
      [created, storeId, categoryId, supplierId],
    )
    if (!rowCount) throw new HttpError(422, 'nothing_to_count', 'Aucun article à compter dans ce choix')
    return created
  }).catch(countConflict)
  res.status(201).json({ id: countId })
})

/** Reads an open count and keeps it open until the end of the transaction. */
async function lockOpenCount(db: pg.PoolClient, countId: number, storeId: number, mode: 'SHARE' | 'UPDATE') {
  const { rows } = await db.query<{ status: string }>(`SELECT status FROM stock_counts WHERE id = $1 AND store_id = $2 FOR ${mode}`, [
    countId,
    storeId,
  ])
  if (!rows[0]) throw countNotFound()
  if (rows[0].status !== 'open') throw new HttpError(409, 'count_closed', 'Cet inventaire est terminé')
}

// One line at a time, saved as it is typed: several people can count together, and a dead battery loses nothing.
stockRouter.put('/stock/counts/:id/items/:productId', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const countId = id.parse(req.params.id)
  const productId = id.parse(req.params.productId)
  const { counted } = z.object({ counted: quantitySchema.nullable() }).parse(req.body)
  const line = await withTransaction(async (db) => {
    await lockOpenCount(db, countId, storeId, 'SHARE')
    const item = assertCountable((await lockProducts(db, { businessId, storeId }, [productId])).get(productId), counted ?? 0)
    // What the computer believes right now, next to what the hand has just counted.
    const { rows } = await db.query(
      `UPDATE stock_count_items SET counted = $3::numeric, expected = CASE WHEN $3::numeric IS NULL THEN NULL ELSE $4::numeric END,
              counted_by = CASE WHEN $3::numeric IS NULL THEN NULL ELSE $5::int END
       WHERE count_id = $1 AND product_id = $2 RETURNING expected::float AS expected, counted::float AS counted`,
      [countId, productId, counted, item.stock, employeeId],
    )
    if (!rows[0]) throw new HttpError(404, 'product_not_found', 'Cet article ne fait pas partie de l’inventaire')
    return rows[0]
  })
  res.json(line)
})

// Applies the gaps, not the counted values: a bottle sold since its line was counted stays sold.
// Lines left empty change nothing: "not counted" is not "zero".
stockRouter.post('/stock/counts/:id/close', requireRight('stock'), async (req, res) => {
  const { businessId, storeId, employeeId } = authOf(res.locals)
  const countId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    await lockOpenCount(db, countId, storeId, 'UPDATE')
    const { rows: gaps } = await db.query<{ product_id: number; gap: number }>(
      `SELECT product_id, (counted - expected)::float AS gap FROM stock_count_items WHERE count_id = $1 AND counted <> expected ORDER BY product_id`,
      [countId],
    )
    await lockProducts(
      db,
      { businessId, storeId },
      gaps.map((g) => g.product_id),
    )
    for (const g of gaps) await moveStock(db, { storeId, productId: g.product_id, quantity: g.gap, reason: 'count', employeeId, countId })
    await db.query(`UPDATE stock_counts SET status = 'closed', closed_by = $2, closed_at = now() WHERE id = $1`, [countId, employeeId])
  })
  res.status(204).end()
})

stockRouter.post('/stock/counts/:id/cancel', requireRight('stock'), async (req, res) => {
  const { storeId, employeeId } = authOf(res.locals)
  const countId = id.parse(req.params.id)
  await withTransaction(async (db) => {
    await lockOpenCount(db, countId, storeId, 'UPDATE')
    await db.query(`UPDATE stock_counts SET status = 'cancelled', closed_by = $2, closed_at = now() WHERE id = $1`, [countId, employeeId])
  })
  res.status(204).end()
})
