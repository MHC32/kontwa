import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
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

export const CONSOLE = 'http://localhost:5174' // the team console's origin in tests (vitest.config.ts)
const TEAM_COOKIE = '__Host-kontwa_team'

/** The team tables are not the shops': seed() leaves them alone, so each test file empties them itself. */
export const resetTeam = () => pool.query('TRUNCATE team_members RESTART IDENTITY CASCADE')

export type Member = { id: number; email: string; password: string; seed: string; cookie: string }

/**
 * A member of the Kontwa team, double authentication on, already signed in: `cookie` opens the console.
 * Written straight to the tables, with a cheap hash: the real sign-in has its own tests (admin-auth.test.ts).
 */
export async function teamMember(role: 'founder' | 'billing' | 'support' | 'tech', fullName: string = role): Promise<Member> {
  const email = `${fullName.toLowerCase().replace(/\W/g, '')}.${randomUUID().slice(0, 6)}@kontwa.test`
  const password = 'mot-de-passe-equipe'
  const seed = randomUUID()
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO team_members (email, full_name, role, founder_seat, password_hash, totp_seed, totp_enabled_at)
     VALUES ($1, $2, $3, CASE WHEN $3 = 'founder' THEN (SELECT coalesce(max(founder_seat), 0) + 1 FROM team_members) END, $4, $5, now())
     RETURNING id`,
    [email, fullName, role, bcrypt.hashSync(password, 4), seed],
  )
  const token = randomUUID()
  await pool.query(`INSERT INTO team_sessions (token_hash, member_id, verified, expires_at) VALUES ($1, $2, true, now() + interval '1 hour')`, [
    hashToken(token),
    rows[0]!.id,
  ])
  return { id: rows[0]!.id, email, password, seed, cookie: `${TEAM_COOKIE}=${token}` }
}

/** The `name=value` part of the team cookie in an answer, as a browser would send it back. */
export const teamCookieOf = (res: { headers: Record<string, unknown> }) =>
  ([] as string[])
    .concat((res.headers['set-cookie'] as string[] | undefined) ?? [])
    .find((c) => c.startsWith(`${TEAM_COOKIE}=`) && !c.startsWith(`${TEAM_COOKIE}=;`))
    ?.split(';')[0]
