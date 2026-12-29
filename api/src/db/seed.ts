import { readFile } from 'node:fs/promises'
import bcrypt from 'bcryptjs'
import { setComponents } from '../components.js'
import { markEarned } from '../customers.js'
import { setLinks } from '../links.js'
import { TIMEZONE } from '../period.js'
import { pinHmac } from '../pin.js'
import { ALL_RIGHTS } from '../rights.js'
import { addItems } from '../routes/catalog.js'
import { setImage } from '../routes/images.js'
import { SHIFT_CASH, SHIFT_EXPECTED } from '../shift.js'
import { addDemoHistory } from './demo-history.js'
import { pool, withTransaction } from './pool.js'

export const DEMO_EMAIL = 'demo@kontwa.app'
export const DEMO_PHONE = '+50900000000'
export const DEMO_PASSWORD = 'kontwa-demo'
export const DEMO_SELLER_PIN = '2222'
export const DEMO_OWNER_EMAIL = 'patron@kontwa.app'
export const DEMO_OWNER_PIN = '1111'

// Fictional store and generic products, prices in HTG cents.
// Barcodes start with 2: the range kept for codes a shop prints itself, so none belongs to a real brand.
type SeedProduct = {
  name: string
  price: number | null
  stock: number
  category: string
  soldBy?: 'unit' | 'weight'
  sku?: string
  barcode?: string
  tracked?: boolean
  cost?: number // purchase price, for the profit on the dashboard
  lowStockAt?: number
  photo?: string
}
// Drawn for this project, without any brand. Like the migrations, read from src even by the compiled code.
const picture = (name: string) => readFile(new URL(`../../src/db/demo-images/${name}.webp`, import.meta.url))
const CATEGORIES: Array<[string, string]> = [
  ['Épicerie', '#d97706'],
  ['Boissons', '#2563eb'],
  ['Hygiène', '#059669'],
  ['Services', '#7c3aed'],
]
const PRODUCTS: SeedProduct[] = [
  {
    name: 'Riz 5 lb',
    price: 75_000,
    stock: 40,
    category: 'Épicerie',
    sku: 'RIZ-5LB',
    barcode: '2000000000015',
    cost: 60_000,
    lowStockAt: 10,
    photo: 'riz',
  },
  { name: 'Huile 1 L', price: 45_000, stock: 25, category: 'Épicerie', cost: 35_000, lowStockAt: 8, photo: 'huile' },
  { name: 'Spaghetti 500 g', price: 12_500, stock: 60, category: 'Épicerie', cost: 9_000, lowStockAt: 15, photo: 'spaghetti' },
  { name: 'Sucre 2 lb', price: 20_000, stock: 35, category: 'Épicerie', cost: 15_000, lowStockAt: 10, photo: 'sucre' },
  { name: 'Café moulu 250 g', price: 30_000, stock: 20, category: 'Épicerie', cost: 22_000, lowStockAt: 8, photo: 'cafe' },
  { name: 'Lait en poudre 400 g', price: 65_000, stock: 15, category: 'Épicerie', cost: 50_000, lowStockAt: 20, photo: 'lait' },
  { name: 'Eau 1,5 L', price: 7_500, stock: 100, category: 'Boissons', cost: 5_000, lowStockAt: 24, photo: 'eau' },
  { name: 'Savon de lessive', price: 10_000, stock: 50, category: 'Hygiène', cost: 7_000, lowStockAt: 12, photo: 'savon' },
  { name: 'Pâte dentifrice', price: 15_000, stock: 30, category: 'Hygiène', cost: 10_500, lowStockAt: 10, photo: 'dentifrice' },
  { name: 'Hareng saur', price: 25_000, stock: 18, category: 'Épicerie', cost: 18_000, lowStockAt: 20 },
  { name: 'Farine 2 lb', price: 17_500, stock: 22, category: 'Épicerie', cost: 13_000, lowStockAt: 10, photo: 'farine' },
  { name: 'Jus de fruit 1 L', price: 22_500, stock: 24, category: 'Boissons', cost: 16_000, lowStockAt: 12, photo: 'jus' },
  { name: 'Riz en vrac', price: 12_000, stock: 50, category: 'Épicerie', soldBy: 'weight', cost: 9_500, lowStockAt: 15 },
  { name: 'Recharge téléphone', price: null, stock: 0, category: 'Services', tracked: false },
]

export async function seed(): Promise<void> {
  await pool.query(
    'TRUNCATE shift_movements, shifts, discounts, purchase_receipt_items, purchase_receipts, purchase_order_items, purchase_orders, suppliers, stock_movements, stock_transfer_items, stock_transfers, stock_count_items, stock_counts, store_card_events, store_card_movements, store_cards, customers, images, sessions, categories, attempts, payments, payment_intents, payment_methods, ticket_items, tickets, products, employee_stores, store_products, employees, stores, businesses RESTART IDENTITY CASCADE',
  )
  // Paid a year ahead: the demo must never turn read-only in the middle of a showing.
  const business = await pool.query<{ id: number }>(
    `INSERT INTO businesses (name, trial_started_on, paid_until) VALUES ('Boutik Solèy', current_date, current_date + 365) RETURNING id`,
  )
  const businessId = business.rows[0]!.id
  const store = await pool.query<{ id: number }>(
    `INSERT INTO stores (business_id, name, address, receipt_footer) VALUES ($1, $2, $3, $4) RETURNING id`,
    [businessId, 'Boutik Solèy', 'Delmas 33, Port-au-Prince', 'Mèsi anpil, n a wè ankò !'],
  )
  const storeId = store.rows[0]!.id
  await setImage('logo', storeId, businessId, await picture('logo'))
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10)
  const employees: Array<[string, string, string, string, number, string]> = [
    ['Vendeur Démo', DEMO_EMAIL, DEMO_PHONE, 'seller', 5, DEMO_SELLER_PIN],
    ['Patronne Démo', DEMO_OWNER_EMAIL, '+50900000001', 'owner', 0, DEMO_OWNER_PIN],
  ]
  for (const [fullName, email, phone, role, commission, pin] of employees) {
    await pool.query(
      `WITH e AS (
         INSERT INTO employees (business_id, store_id, full_name, email, phone, password_hash, address, commission_rate, role, pin_hmac)
         VALUES ($1, $2, $3, $4, $5, $6, 'Pétion-Ville, Haïti', $7, $8, $9) RETURNING id, store_id
       ) INSERT INTO employee_stores (employee_id, store_id) SELECT id, store_id FROM e`,
      [businessId, storeId, fullName, email, phone, passwordHash, commission, role, pinHmac(businessId, pin)],
    )
  }
  // Every demo price is a multiple of 5 HTG; cash is rounded to 5 HTG for odd totals (weighed goods, later).
  await pool.query(
    `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents) VALUES ($1, 'Espèces', 'cash', 500), ($1, 'Carte', 'card', NULL), ($1, 'MonCash (simulé)', 'mobile', NULL), ($1, 'Carte du magasin', 'store_card', NULL)`,
    [storeId],
  )
  const categoryIds = new Map<string, number>()
  for (const [name, color] of CATEGORIES) {
    const { rows } = await pool.query<{ id: number }>('INSERT INTO categories (business_id, name, color) VALUES ($1, $2, $3) RETURNING id', [
      businessId,
      name,
      color,
    ])
    categoryIds.set(name, rows[0]!.id)
  }
  for (const p of PRODUCTS) {
    const { rows } = await pool.query<{ id: number }>(
      `WITH p AS (
         INSERT INTO products (business_id, name, price_cents, category_id, sold_by, sku, barcode, track_stock, cost_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id
       ) INSERT INTO store_products (store_id, product_id, stock, low_stock_at) SELECT $10, id, $11, $12 FROM p RETURNING product_id AS id`,
      [
        businessId,
        p.name,
        p.price,
        categoryIds.get(p.category),
        p.soldBy ?? 'unit',
        p.sku ?? null,
        p.barcode ?? null,
        p.tracked ?? true,
        p.cost ?? null,
        storeId,
        p.stock,
        p.lowStockAt ?? null,
      ],
    )
    if (p.photo) await setImage('photo', rows[0]!.id, businessId, await picture(p.photo))
  }
  await openingStock(storeId)
}

/** The line that explains what was on the shelves the day the shop opened on Kontwa, before any demo sale. */
const openingStock = (storeId: number) =>
  pool.query(
    `INSERT INTO stock_movements (store_id, product_id, quantity, stock_after, reason, created_at)
     SELECT store_id, product_id, stock, stock, 'initial', now() - interval '31 days' FROM store_products WHERE store_id = $1 AND stock <> 0 ORDER BY product_id`,
    [storeId],
  )

/** A second shop for the demo, with its own shelves, one of its own prices and its own manager. Never in the tests. */
export async function addSecondStore(): Promise<void> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO stores (business_id, name, address, receipt_footer, logo_id)
     SELECT business_id, 'Solèy Pétion-Ville', 'Rue Grégoire, Pétion-Ville', receipt_footer, NULL FROM stores WHERE id = 1 RETURNING id`,
  )
  const storeId = rows[0]!.id
  await setImage('logo', storeId, 1, await picture('logo'))
  await pool.query(
    `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents) SELECT $1, name, kind, rounding_step_cents FROM payment_methods WHERE store_id = 1 ORDER BY id`,
    [storeId],
  )
  // Rice costs more up the hill, and the herring is not sold there.
  await pool.query(
    `INSERT INTO store_products (store_id, product_id, stock, low_stock_at, price_cents, available)
     SELECT $1, o.product_id, CASE WHEN o.stock > 0 THEN (o.stock * 0.6)::int + 6 ELSE 0 END, o.low_stock_at,
            CASE WHEN p.sku = 'RIZ-5LB' THEN 80000 END, p.name <> 'Hareng saur'
     FROM store_products o JOIN products p ON p.id = o.product_id WHERE o.store_id = 1`,
    [storeId],
  )
  await openingStock(storeId)
  await pool.query(
    `WITH e AS (
       INSERT INTO employees (business_id, store_id, full_name, email, password_hash, role, pin_hmac)
       VALUES (1, $1, 'Gérante Démo', 'gerante@kontwa.app', $2, 'manager', $3) RETURNING id, store_id
     ) INSERT INTO employee_stores (employee_id, store_id) SELECT id, store_id FROM e`,
    [storeId, await bcrypt.hash(DEMO_PASSWORD, 10), pinHmac(1, '3333')],
  )
}

/** What the base items do not show: versions, an item made of others, and extras. After the second shop, so both sell them, and after the history, which knows nothing of them. */
export async function addDemoCatalog(): Promise<void> {
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number; store_id: number; business_id: number }>(
      `SELECT id, store_id, business_id FROM employees WHERE role = 'owner' AND business_id = 1`,
    )
    const me = {
      employeeId: rows[0]!.id,
      storeId: rows[0]!.store_id,
      businessId: rows[0]!.business_id,
      role: 'owner' as const,
      rights: ALL_RIGHTS,
      deviceId: null,
    }
    const idOf = async (table: 'categories' | 'products', name: string) =>
      (await db.query<{ id: number }>(`SELECT id FROM ${table} WHERE business_id = 1 AND name = $1`, [name])).rows[0]!.id
    const base = { soldBy: 'unit' as const, sku: null, barcode: null, lowStockAt: null }

    const { rows: family } = await db.query<{ id: number }>(
      `INSERT INTO product_families (business_id, name, options) VALUES (1, 'T-shirt Solèy', '{Taille,Couleur}') RETURNING id`,
    )
    await addItems(
      db,
      me,
      ['S', 'M', 'L'].flatMap((size) =>
        ['Blanc', 'Bleu'].map((color) => ({
          ...base,
          name: `T-shirt Solèy (${size}, ${color})`,
          categoryId: null,
          priceCents: size === 'L' ? 65_000 : 60_000,
          costCents: 35_000,
          trackStock: true,
          stock: 8,
          color: '#93bdf0',
          optionValues: [size, color],
        })),
      ),
      family[0]!.id,
    )

    const composite = { ...base, categoryId: await idOf('categories', 'Épicerie'), costCents: null, trackStock: false, stock: 0 }
    const [basket] = await addItems(db, me, [
      { ...composite, name: 'Panier de la semaine', priceCents: 160_000, description: 'Riz, huile et sel, moins cher ensemble', color: '#9fcf8a' },
    ])
    await setComponents(db, 1, basket!, [
      { productId: await idOf('products', 'Riz 5 lb'), quantity: 1 },
      { productId: await idOf('products', 'Huile 1 L'), quantity: 1 },
    ])

    const { rows: groups } = await db.query<{ id: number }>(
      `INSERT INTO modifier_groups (business_id, name, required, multiple) VALUES (1, 'Suppléments', false, true), (1, 'Pain', true, false) RETURNING id`,
    )
    await db.query(
      `INSERT INTO modifier_options (group_id, name, price_cents, position) VALUES
         ($1, 'Fromage', 10000, 0), ($1, 'Avocat', 7500, 1), ($1, 'Piment', 0, 2), ($2, 'Rond', 0, 0), ($2, 'Long', 2500, 1)`,
      [groups[0]!.id, groups[1]!.id],
    )
    const [sandwich] = await addItems(db, me, [
      { ...composite, name: 'Sandwich', categoryId: null, priceCents: 35_000, costCents: 18_000, color: '#f8b347' },
    ])
    await setLinks(
      db,
      'modifier',
      1,
      sandwich!,
      groups.map((g) => g.id),
    )
  })
}

/** A small restaurant of the same owner: two rooms, a kitchen and a bar. The last one, so the other shops never sell its dishes. */
export async function addDemoRestaurant(): Promise<void> {
  await withTransaction(async (db) => {
    const one = async (sql: string, values: unknown[] = []) => (await db.query<{ id: number }>(sql, values)).rows[0]!.id
    const storeId = await one(
      `INSERT INTO stores (business_id, name, address, receipt_footer, restaurant) VALUES (1, 'Solèy Café', 'Place Boyer, Pétion-Ville', 'Mèsi, bon apeti !', true) RETURNING id`,
    )
    await db.query(
      `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents) SELECT $1, name, kind, rounding_step_cents FROM payment_methods WHERE store_id = 1 ORDER BY id`,
      [storeId],
    )
    await db.query('INSERT INTO employee_stores (employee_id, store_id) SELECT id, $1 FROM employees WHERE business_id = 1', [storeId])
    const menu: Array<[category: string, color: string, station: string, dishes: Array<[name: string, price: number, cost: number]>]> = [
      ['Plats', '#e0785a', 'Cuisine', [['Griot bananes', 60_000, 28_000], ['Poulet en sauce', 55_000, 25_000], ['Poisson grillé', 85_000, 45_000], ['Riz djon djon', 35_000, 15_000]]], // biome-ignore format: a menu reads as a table
      ['Boissons du bar', '#5aa9c9', 'Bar', [['Jus de chadèque', 20_000, 7_000], ['Citronnade', 15_000, 4_000], ['Café serré', 10_000, 3_000]]], // biome-ignore format: a menu reads as a table
    ]
    for (const [category, color, station, dishes] of menu) {
      const categoryId = await one('INSERT INTO categories (business_id, name, color) VALUES (1, $1, $2) RETURNING id', [category, color])
      const stationId = await one('INSERT INTO stations (store_id, name) VALUES ($1, $2) RETURNING id', [storeId, station])
      await db.query('INSERT INTO station_categories (store_id, category_id, station_id) VALUES ($1, $2, $3)', [storeId, categoryId, stationId])
      for (const [name, price, cost] of dishes) {
        const productId = await one(
          'INSERT INTO products (business_id, name, category_id, price_cents, cost_cents, track_stock) VALUES (1, $1, $2, $3, $4, false) RETURNING id',
          [name, categoryId, price, cost],
        )
        await db.query('INSERT INTO store_products (store_id, product_id, available) SELECT id, $2, id = $1 FROM stores WHERE business_id = 1', [
          storeId,
          productId,
        ])
      }
    }
    await db.query(
      'INSERT INTO store_products (store_id, product_id, available) SELECT $1, id, false FROM products WHERE business_id = 1 ON CONFLICT DO NOTHING',
      [storeId],
    )
    await db.query(
      `INSERT INTO dining_tables (store_id, room, name)
       SELECT $1, CASE WHEN n <= 6 THEN 'Salle' ELSE 'Terrasse' END, 'Table ' || n FROM generate_series(1, 10) n ORDER BY n`,
      [storeId],
    )
  })
}

/** Two suppliers, an order on its way and one being written. No delivery: the stock stays as seeded. */
export async function addDemoPurchases(): Promise<void> {
  await pool.query(
    `INSERT INTO suppliers (business_id, name, phone, note) VALUES
       (1, 'Dépôt Lakay', '+50937000101', 'Livre le mardi et le vendredi'), (1, 'Boissons Cap-Rouge', '+50937000102', NULL)`,
  )
  await pool.query(
    `INSERT INTO purchase_orders (store_id, supplier_id, client_id, status, expected_on, created_by, created_at, ordered_at) VALUES
       (1, 1, gen_random_uuid(), 'ordered', current_date + 2, $1, now() - interval '1 day', now() - interval '1 day'),
       (1, 2, gen_random_uuid(), 'draft', NULL, $1, now(), NULL)`,
    [(await pool.query<{ id: number }>(`SELECT id FROM employees WHERE role = 'owner'`)).rows[0]!.id],
  )
  // Cases of ten at cost: what an item is bought by is never how it is sold.
  await pool.query(
    `INSERT INTO purchase_order_items (order_id, product_id, packs, pack_size, pack_cost_cents)
     SELECT CASE WHEN c.name = 'Boissons' THEN 2 ELSE 1 END, p.id, 2, 10, p.cost_cents * 10
     FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.track_stock AND p.sold_by = 'unit' AND p.cost_cents IS NOT NULL AND p.id <= 12`,
  )
}

/** Drawers for the last ten days, tied to the demo sales: most are right, some are a little short. Today's are still open. */
export async function addDemoShifts(): Promise<void> {
  await pool.query(
    `INSERT INTO discounts (business_id, name, kind, value, restricted) VALUES
       (1, 'Bon client', 'percent', 500, false), (1, 'Fin de journée', 'amount', 5000, false), (1, 'Geste du patron', 'percent', 2000, true)`,
  )
  await pool.query('INSERT INTO discount_stores SELECT d.id, s.id FROM discounts d JOIN stores s ON s.business_id = d.business_id')
  await pool.query(
    `WITH days AS (
       SELECT store_id, employee_id, (created_at AT TIME ZONE $1)::date AS day, min(created_at) AS first, max(created_at) AS last FROM tickets
       WHERE (created_at AT TIME ZONE $1)::date > (now() AT TIME ZONE $1)::date - 10 GROUP BY 1, 2, 3
     ), made AS (
       INSERT INTO shifts (store_id, employee_id, client_id, float_cents, opened_at)
       SELECT store_id, employee_id, gen_random_uuid(), 200000, first - interval '10 minutes' FROM days
       WHERE day = (now() AT TIME ZONE $1)::date RETURNING 1
     )
     INSERT INTO shifts (store_id, employee_id, client_id, float_cents, opened_at, closed_at, closed_by, expected_cents, counted_cents)
     SELECT store_id, employee_id, gen_random_uuid(), 200000, first - interval '10 minutes', last + interval '15 minutes', employee_id, 0, 0
     FROM days WHERE day < (now() AT TIME ZONE $1)::date ORDER BY last`,
    [TIMEZONE],
  )
  await pool.query(
    `UPDATE tickets t SET shift_id = s.id, cancel_shift_id = CASE WHEN t.status = 'cancelled' THEN s.id END FROM shifts s
     WHERE s.store_id = t.store_id AND s.employee_id = t.employee_id AND t.created_at BETWEEN s.opened_at AND coalesce(s.closed_at, now())`,
  )
  await pool.query(
    `INSERT INTO shift_movements (shift_id, client_id, amount_cents, reason, employee_id, created_at)
     SELECT id, gen_random_uuid(), -50000, 'Transport d’une livraison', employee_id, opened_at + interval '2 hours' FROM shifts WHERE id % 4 = 0`,
  )
  await pool.query(
    `UPDATE shifts x SET expected_cents = e.cents, counted_cents = greatest(0, e.cents - CASE x.id % 5 WHEN 2 THEN 7500 WHEN 4 THEN -2500 ELSE 0 END)
     FROM (SELECT s.id, ${SHIFT_EXPECTED} AS cents FROM shifts s, ${SHIFT_CASH}) e WHERE e.id = x.id AND x.closed_at IS NOT NULL`,
  )
}

/** A few regulars, some of whom have earned a card by now. */
export async function addDemoCustomers(): Promise<void> {
  await pool.query(
    `INSERT INTO customers (business_id, number, full_name, phone, note, created_by, created_at)
     SELECT 1, n, name, phone, note, 1, now() - interval '35 days' FROM (VALUES
       (1, 'Marie-Ange Lafleur', '+50937000201', 'Commande le riz pour son restaurant'), (2, 'Wilner Beauvoir', '+50937000202', NULL),
       (3, 'Nadège Saint-Clair', '+50937000203', NULL), (4, 'Ti Jo', NULL, 'Paie toujours en espèces'),
       (5, 'Roseline Duvivier', '+50937000205', NULL), (6, 'Frantz Delorme', '+50937000206', NULL)) c (n, name, phone, note)`,
  )
  // Some come far more often than others. A refund follows the sale it pays back.
  await pool.query(`UPDATE tickets SET customer_id = (ARRAY[1, 1, 1, 2, 2, 3, 3, 4, 5, 6])[1 + id % 23] WHERE kind = 'sale'`)
  await pool.query('UPDATE tickets r SET customer_id = s.customer_id FROM tickets s WHERE s.id = r.refund_of')
  await pool.query(`UPDATE businesses SET card_rule = 'purchases', card_rule_purchases = 25, card_rule_min_cents = 25000 WHERE id = 1`)
  await markEarned(pool, 1)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seed()
  await addSecondStore()
  await addDemoPurchases()
  const tickets = await addDemoHistory()
  await addDemoShifts()
  await addDemoCustomers()
  await addDemoCatalog()
  await addDemoRestaurant()
  console.log(`Seeded with ${tickets} fictional tickets over 30 days. Owner: ${DEMO_OWNER_EMAIL}, seller: ${DEMO_EMAIL}, password ${DEMO_PASSWORD}`)
  await pool.end()
}
