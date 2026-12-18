import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool } from './pool.js'

// Points to api/src/db/migrations from both src/db (tsx) and dist/db (compiled), since tsc does not copy .sql files.
export const MIGRATIONS_DIR = new URL('../../src/db/migrations/', import.meta.url)

// Any fixed number works: every Kontwa process asks for the same lock, so two servers starting
// at the same time migrate one after the other instead of applying the same file twice.
const LOCK_ID = 4_242_001

/** Applies, in name order, every `NNNN_name.sql` file not yet recorded in `schema_migrations`. */
export async function migrate(dir: string = fileURLToPath(MIGRATIONS_DIR)): Promise<void> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort()
  const client = await pool.connect()
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID])
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version    text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    )
    const { rows } = await client.query<{ version: string }>('SELECT version FROM schema_migrations')
    const applied = new Set(rows.map((r) => r.version))

    for (const file of files) {
      const version = file.slice(0, -'.sql'.length)
      if (applied.has(version)) continue
      // One transaction per file: a failing file leaves no half-applied change and is not recorded.
      await client.query('BEGIN')
      try {
        await client.query(await readFile(join(dir, file), 'utf8'))
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${file} failed`, { cause: error })
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {})
    client.release()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await migrate()
  console.log('Migrations applied')
  await pool.end()
}
