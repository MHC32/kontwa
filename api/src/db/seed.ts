import { readFile } from 'node:fs/promises'
import bcrypt from 'bcryptjs'
import { pinHmac } from '../pin.js'
import { setImage } from '../routes/images.js'
import { addDemoHistory } from './demo-history.js'
import { pool } from './pool.js'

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
    'TRUNCATE store_card_events, store_card_movements, store_cards, images, sessions, categories, pin_attempts, payments, payment_intents, payment_methods, ticket_items, tickets, products, employees, stores RESTART IDENTITY CASCADE',
  )
  const store = await pool.query<{ id: number }>(`INSERT INTO stores (name, address, receipt_footer) VALUES ($1, $2, $3) RETURNING id`, [
    'Boutik Solèy',
    'Delmas 33, Port-au-Prince',
    'Mèsi anpil, n a wè ankò !',
  ])
  const storeId = store.rows[0]!.id
  await setImage('logo', storeId, storeId, await picture('logo'))
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10)
  const employees: Array<[string, string, string, string, number, string]> = [
    ['Vendeur Démo', DEMO_EMAIL, DEMO_PHONE, 'seller', 5, DEMO_SELLER_PIN],
    ['Patronne Démo', DEMO_OWNER_EMAIL, '+50900000001', 'owner', 0, DEMO_OWNER_PIN],
  ]
  for (const [fullName, email, phone, role, commission, pin] of employees) {
    await pool.query(
      `INSERT INTO employees (store_id, full_name, email, phone, password_hash, address, commission_rate, role, pin_hmac)
       VALUES ($1, $2, $3, $4, $5, 'Pétion-Ville, Haïti', $6, $7, $8)`,
      [storeId, fullName, email, phone, passwordHash, commission, role, pinHmac(storeId, pin)],
    )
  }
  // Every demo price is a multiple of 5 HTG; cash is rounded to 5 HTG for odd totals (weighed goods, later).
  await pool.query(
    `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents) VALUES ($1, 'Espèces', 'cash', 500), ($1, 'Carte', 'card', NULL), ($1, 'MonCash (simulé)', 'mobile', NULL), ($1, 'Carte du magasin', 'store_card', NULL)`,
    [storeId],
  )
  const categoryIds = new Map<string, number>()
  for (const [name, color] of CATEGORIES) {
    const { rows } = await pool.query<{ id: number }>('INSERT INTO categories (store_id, name, color) VALUES ($1, $2, $3) RETURNING id', [
      storeId,
      name,
      color,
    ])
    categoryIds.set(name, rows[0]!.id)
  }
  for (const p of PRODUCTS) {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO products (store_id, name, price_cents, stock, category_id, sold_by, sku, barcode, track_stock, cost_cents, low_stock_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        storeId,
        p.name,
        p.price,
        p.stock,
        categoryIds.get(p.category),
        p.soldBy ?? 'unit',
        p.sku ?? null,
        p.barcode ?? null,
        p.tracked ?? true,
        p.cost ?? null,
        p.lowStockAt ?? null,
      ],
    )
    if (p.photo) await setImage('photo', rows[0]!.id, storeId, await picture(p.photo))
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seed()
  const tickets = await addDemoHistory()
  console.log(`Seeded with ${tickets} fictional tickets over 30 days. Owner: ${DEMO_OWNER_EMAIL}, seller: ${DEMO_EMAIL}, password ${DEMO_PASSWORD}`)
  await pool.end()
}
