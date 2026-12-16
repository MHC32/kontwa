import { readFile } from 'node:fs/promises'
import { pool } from './pool.js'

export async function migrate(): Promise<void> {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  await pool.query(sql)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await migrate()
  console.log('Schema applied')
  await pool.end()
}
