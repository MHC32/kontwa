import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const tableExists = async (name: string) =>
  (await pool.query('SELECT to_regclass($1) AS t', [name])).rows[0].t !== null

let dir = ''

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
    expect(await versions()).toEqual(['0001_initial'])
    expect(await tableExists('tickets')).toBe(true)
  })

  it('does nothing the second time', async () => {
    await migrate()
    await migrate()
    expect(await versions()).toEqual(['0001_initial'])
  })

  it('applies a new file once, in order', async () => {
    await writeFile(join(dir, '0002_probe.sql'), 'CREATE TABLE probe (id int);')
    await migrate(dir)
    await migrate(dir)
    expect(await versions()).toEqual(['0001_initial', '0002_probe'])
    expect(await tableExists('probe')).toBe(true)
  })

  it('rolls back a failing migration entirely and does not record it', async () => {
    await writeFile(join(dir, '0002_broken.sql'), 'CREATE TABLE half (id int); SELECT no_such_function();')
    await expect(migrate(dir)).rejects.toThrow()
    expect(await versions()).toEqual(['0001_initial'])
    expect(await tableExists('half')).toBe(false)
  })
})
