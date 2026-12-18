import bcrypt from 'bcryptjs'
import { pinHmac } from '../pin.js'
import { pool } from './pool.js'

export const DEMO_EMAIL = 'demo@kontwa.app'
export const DEMO_PHONE = '+50900000000'
export const DEMO_PASSWORD = 'kontwa-demo'
export const DEMO_SELLER_PIN = '2222'
export const DEMO_OWNER_EMAIL = 'patron@kontwa.app'
export const DEMO_OWNER_PIN = '1111'

// Fictional store and generic products, prices in HTG cents.
const PRODUCTS: Array<[string, number, number]> = [
  ['Riz 5 lb', 75_000, 40],
  ['Huile 1 L', 45_000, 25],
  ['Spaghetti 500 g', 12_500, 60],
  ['Sucre 2 lb', 20_000, 35],
  ['Café moulu 250 g', 30_000, 20],
  ['Lait en poudre 400 g', 65_000, 15],
  ['Eau 1,5 L', 7_500, 100],
  ['Savon de lessive', 10_000, 50],
  ['Pâte dentifrice', 15_000, 30],
  ['Hareng saur', 25_000, 18],
  ['Farine 2 lb', 17_500, 22],
  ['Jus de fruit 1 L', 22_500, 24],
]

export async function seed(): Promise<void> {
  await pool.query('TRUNCATE pin_attempts, payments, payment_intents, payment_methods, ticket_items, tickets, products, employees, stores RESTART IDENTITY CASCADE')
  const store = await pool.query<{ id: number }>(
    `INSERT INTO stores (name, address) VALUES ($1, $2) RETURNING id`,
    ['Boutik Kontwa (démo)', 'Delmas 33, Port-au-Prince, Haïti'],
  )
  const storeId = store.rows[0]!.id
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
    `INSERT INTO payment_methods (store_id, name, kind, rounding_step_cents) VALUES ($1, 'Espèces', 'cash', 500), ($1, 'Carte', 'card', NULL), ($1, 'MonCash (simulé)', 'mobile', NULL)`,
    [storeId],
  )
  for (const [name, price, stock] of PRODUCTS) {
    await pool.query('INSERT INTO products (store_id, name, price_cents, stock) VALUES ($1, $2, $3, $4)', [storeId, name, price, stock])
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seed()
  console.log(`Seeded. Log in with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`)
  await pool.end()
}
