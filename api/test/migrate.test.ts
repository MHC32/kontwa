import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { MIGRATIONS_DIR, migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'

// These tests wipe the database: refuse to run anywhere but a test database.
if (!process.env.DATABASE_URL?.includes('test')) throw new Error('migrate.test.ts must run on a test database')

const versions = async () =>
  (await pool.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version')).rows.map((r) => r.version)
const tableExists = async (name: string) => (await pool.query('SELECT to_regclass($1) AS t', [name])).rows[0].t !== null

let dir = ''
// The real migrations, so the test does not need updating each time a file is added.
const real = (await readdir(fileURLToPath(MIGRATIONS_DIR)))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => f.slice(0, -4))

beforeEach(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  // A scratch copy of the real migrations, so tests can add files without touching src/.
  dir = await mkdtemp(join(tmpdir(), 'kontwa-migrations-'))
  await cp(fileURLToPath(MIGRATIONS_DIR), dir, { recursive: true })
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await migrate() // leave the real schema in place for the other test files
  await pool.end()
})

describe('migrate', () => {
  it('applies the initial migration on an empty database', async () => {
    await migrate()
    expect(real[0]).toBe('0001_initial')
    expect(await versions()).toEqual(real)
    expect(await tableExists('tickets')).toBe(true)
  })

  it('does nothing the second time', async () => {
    await migrate()
    await migrate()
    expect(await versions()).toEqual(real)
  })

  it('applies a new file once, in order', async () => {
    await writeFile(join(dir, '9999_probe.sql'), 'CREATE TABLE probe (id int);')
    await migrate(dir)
    await migrate(dir)
    expect(await versions()).toEqual([...real, '9999_probe'])
    expect(await tableExists('probe')).toBe(true)
  })

  it('0004 turns each old ticket into a cash payment without losing the change given', async () => {
    const before0004 = await mkdtemp(join(tmpdir(), 'kontwa-before-0004-'))
    for (const f of real.filter((v) => v < '0004')) await cp(join(dir, `${f}.sql`), join(before0004, `${f}.sql`))
    await migrate(before0004)
    await pool.query(`INSERT INTO stores (name) VALUES ('Boutique')`)
    await pool.query(`INSERT INTO employees (store_id, full_name, phone, password_hash) VALUES (1, 'Ancien', '+50900000002', 'x')`)
    await pool.query(
      `INSERT INTO tickets (code, store_id, employee_id, total_cents, amount_received_cents, change_cents) VALUES ('OLD1', 1, 1, 75000, 100000, 25000)`,
    )
    await rm(before0004, { recursive: true, force: true })

    await migrate(dir)
    const { rows } = await pool.query('SELECT method_name, kind, amount_cents, tendered_cents, change_cents FROM payments')
    expect(rows).toEqual([{ method_name: 'Espèces', kind: 'cash', amount_cents: 75000, tendered_cents: 100000, change_cents: 25000 }])
  })

  it('0006 turns an old deleted ticket into a cancelled one, keeping its date', async () => {
    const before0006 = await mkdtemp(join(tmpdir(), 'kontwa-before-0006-'))
    for (const f of real.filter((v) => v < '0006')) await cp(join(dir, `${f}.sql`), join(before0006, `${f}.sql`))
    await migrate(before0006)
    await pool.query(`INSERT INTO stores (name) VALUES ('Boutique')`)
    await pool.query(`INSERT INTO employees (store_id, full_name, phone, password_hash) VALUES (1, 'Ancien', '+50900000002', 'x')`)
    await pool.query(
      `INSERT INTO tickets (code, store_id, employee_id, total_cents, status, deleted_at) VALUES ('OLD2', 1, 1, 75000, 'deleted', '2026-12-01T12:00:00Z')`,
    )
    await rm(before0006, { recursive: true, force: true })

    await migrate(dir)
    const { rows } = await pool.query(`SELECT status, cancelled_by, cancelled_at = '2026-12-01T12:00:00Z' AS same_date FROM tickets`)
    expect(rows).toEqual([{ status: 'cancelled', cancelled_by: 1, same_date: true }])
  })

  it('0009 gives old ticket lines their total, and keeps whole quantities', async () => {
    const before0009 = await mkdtemp(join(tmpdir(), 'kontwa-before-0009-'))
    for (const f of real.filter((v) => v < '0009')) await cp(join(dir, `${f}.sql`), join(before0009, `${f}.sql`))
    await migrate(before0009)
    await pool.query(`INSERT INTO stores (name) VALUES ('Boutique')`)
    await pool.query(`INSERT INTO employees (store_id, full_name, phone, password_hash) VALUES (1, 'Ancien', '+50900000002', 'x')`)
    await pool.query(`INSERT INTO products (store_id, name, price_cents, stock) VALUES (1, 'Riz', 75000, 10)`)
    await pool.query(`INSERT INTO tickets (code, store_id, employee_id, total_cents) VALUES ('OLD3', 1, 1, 150000)`)
    await pool.query(`INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity) VALUES (1, 1, 'Riz', 75000, 2)`)
    await rm(before0009, { recursive: true, force: true })

    await migrate(dir)
    const { rows } = await pool.query(`SELECT quantity::float AS quantity, line_total_cents FROM ticket_items`)
    expect(rows).toEqual([{ quantity: 2, line_total_cents: 150_000 }])
  })

  it('0021 turns each shop into a business that keeps its stock, its people, their PINs and its cards', async () => {
    const before0021 = await mkdtemp(join(tmpdir(), 'kontwa-before-0021-'))
    for (const f of real.filter((v) => v < '0021')) await cp(join(dir, `${f}.sql`), join(before0021, `${f}.sql`))
    await migrate(before0021)
    await pool.query(`INSERT INTO stores (id, name, card_pin_from_cents, card_design) VALUES (3, 'Un', 5000, 'madras'), (7, 'Deux', 0, 'soley')`)
    await pool.query(`INSERT INTO employees (store_id, full_name, pin_hmac) VALUES (3, 'Rose', 'abc'), (7, 'Jean', 'abc')`)
    await pool.query(
      `INSERT INTO products (store_id, name, price_cents, stock, low_stock_at) VALUES (3, 'Riz', 75000, 10, 2), (7, 'Riz', 80000, -1, NULL)`,
    )
    await pool.query(`INSERT INTO payment_methods (store_id, name, kind) VALUES (3, 'Espèces', 'cash')`)
    await pool.query(
      `INSERT INTO store_cards (store_id, token_hash, holder_name, pin_hmac, balance_cents, customer_number) VALUES (3, 'h', 'Cliente', 'x', 500, 1)`,
    )
    await pool.query(
      `INSERT INTO store_card_movements (card_id, kind, amount_cents, balance_after_cents, employee_id, method_id, client_id)
       VALUES (1, 'top_up', 500, 500, 1, 1, gen_random_uuid())`,
    )
    await rm(before0021, { recursive: true, force: true })

    await migrate(dir)
    const all = async (sql: string) => (await pool.query(sql)).rows
    expect(await all('SELECT id, name, card_pin_from_cents AS pin, card_design AS design FROM businesses ORDER BY id')).toEqual([
      { id: 3, name: 'Un', pin: 5000, design: 'madras' },
      { id: 7, name: 'Deux', pin: 0, design: 'soley' },
    ])
    expect(await all('SELECT store_id, product_id, stock::float AS stock, low_stock_at::float AS low FROM store_products ORDER BY 1')).toEqual([
      { store_id: 3, product_id: 1, stock: 10, low: 2 },
      { store_id: 7, product_id: 2, stock: -1, low: null },
    ])
    expect(await all('SELECT business_id, store_id, pin_hmac FROM employees ORDER BY id')).toEqual([
      { business_id: 3, store_id: 3, pin_hmac: 'abc' },
      { business_id: 7, store_id: 7, pin_hmac: 'abc' },
    ])
    expect(await all('SELECT m.store_id, c.business_id FROM store_card_movements m JOIN store_cards c ON c.id = m.card_id')).toEqual([
      { store_id: 3, business_id: 3 },
    ])
    // 0025: the name written on the card became a customer.
    expect(await all('SELECT c.business_id, c.number, c.full_name FROM store_cards k JOIN customers c ON c.id = k.customer_id')).toEqual([
      { business_id: 3, number: 1, full_name: 'Cliente' },
    ])
    // The next business gets a free number, and the history of cards is locked again.
    expect(
      await all('SELECT store_id, quantity::float AS q, stock_after::float AS after, reason, employee_id FROM stock_movements ORDER BY store_id'),
    ).toEqual([
      { store_id: 3, q: 10, after: 10, reason: 'initial', employee_id: null },
      { store_id: 7, q: -1, after: -1, reason: 'initial', employee_id: null },
    ])
    expect(await all(`INSERT INTO businesses (name) VALUES ('Trois') RETURNING id`)).toEqual([{ id: 8 }])
    await expect(pool.query('DELETE FROM store_card_movements')).rejects.toThrow('append-only')
  })

  it('0029 ties each old refund line to the line it paid back', async () => {
    const before0029 = await mkdtemp(join(tmpdir(), 'kontwa-before-0029-'))
    for (const f of real.filter((v) => v < '0028')) await cp(join(dir, `${f}.sql`), join(before0029, `${f}.sql`))
    await migrate(before0029)
    await pool.query(`INSERT INTO businesses (name) VALUES ('Boutique')`)
    await pool.query(`INSERT INTO stores (business_id, name) VALUES (1, 'Boutique')`)
    await pool.query(`INSERT INTO employees (business_id, store_id, full_name) VALUES (1, 1, 'Rose')`)
    await pool.query(`INSERT INTO products (business_id, name, price_cents) VALUES (1, 'Riz', 75000), (1, 'Huile', 45000)`)
    await pool.query(`INSERT INTO tickets (code, store_id, employee_id, total_cents) VALUES ('S1', 1, 1, 120000)`)
    await pool.query(`INSERT INTO tickets (code, store_id, employee_id, total_cents, kind, refund_of) VALUES ('R1', 1, 1, 45000, 'refund', 1)`)
    await pool.query(
      `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity, line_total_cents)
       VALUES (1, 1, 'Riz', 75000, 1, 75000), (1, 2, 'Huile', 45000, 1, 45000), (2, 2, 'Huile', 45000, 1, 45000)`,
    )
    await rm(before0029, { recursive: true, force: true })

    await migrate(dir)
    const { rows } = await pool.query(
      `SELECT t.code, i.name, s.name AS pays_back FROM ticket_items i JOIN tickets t ON t.id = i.ticket_id LEFT JOIN ticket_items s ON s.id = i.sale_line_id ORDER BY i.id`,
    )
    expect(rows).toEqual([
      { code: 'S1', name: 'Riz', pays_back: null },
      { code: 'S1', name: 'Huile', pays_back: null },
      { code: 'R1', name: 'Huile', pays_back: 'Huile' },
    ])
  })

  it('rolls back a failing migration entirely and does not record it', async () => {
    await writeFile(join(dir, '9999_broken.sql'), 'CREATE TABLE half (id int); SELECT no_such_function();')
    await expect(migrate(dir)).rejects.toThrow()
    expect(await versions()).toEqual(real)
    expect(await tableExists('half')).toBe(false)
  })
})
