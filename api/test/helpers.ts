import { randomUUID } from 'node:crypto'
import { hashToken } from '../src/auth.js'
import { pool } from '../src/db/pool.js'

/** Somebody else's shop, with its own business: nothing of it may ever show, nor change. */
export async function strangerShop(name = 'Autre'): Promise<{ businessId: number; storeId: number }> {
  const { rows } = await pool.query<{ businessId: number; storeId: number }>(
    `WITH b AS (INSERT INTO businesses (name) VALUES ($1) RETURNING id)
     INSERT INTO stores (business_id, name) SELECT id, $1 FROM b RETURNING business_id AS "businessId", id AS "storeId"`,
    [name],
  )
  return rows[0]!
}

/** An item written straight to the tables, on the shelf of one shop. */
export async function putItem(shop: { businessId: number; storeId: number }, name: string, priceCents: number, stock: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `WITH p AS (INSERT INTO products (business_id, name, price_cents) VALUES ($1, $2, $3) RETURNING id)
     INSERT INTO store_products (store_id, product_id, stock) SELECT $4, id, $5 FROM p RETURNING product_id AS id`,
    [shop.businessId, name, priceCents, shop.storeId, stock],
  )
  return rows[0]!.id
}

/** A till installed in a shop, ready for a PIN. */
export async function installTill(storeId: number): Promise<string> {
  const token = randomUUID()
  await pool.query(`INSERT INTO devices (store_id, name, token_hash, installed_by) SELECT $1, 'Test', $2, min(id) FROM employees`, [
    storeId,
    hashToken(token),
  ])
  return token
}
