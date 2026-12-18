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

  it('rolls back a failing migration entirely and does not record it', async () => {
    await writeFile(join(dir, '9999_broken.sql'), 'CREATE TABLE half (id int); SELECT no_such_function();')
    await expect(migrate(dir)).rejects.toThrow()
    expect(await versions()).toEqual(real)
    expect(await tableExists('half')).toBe(false)
  })
})
