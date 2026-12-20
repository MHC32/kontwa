import { pool } from './db/pool.js'
import { HttpError } from './http.js'

const MAX_FAILURES = 5
const LOCK = '5 minutes'
const MEMORY = '1 hour' // older mistakes no longer count

/** `key` says what is tried and from where, so that one person's mistakes never lock the others out. */
export async function assertNotLocked(...keys: string[]): Promise<void> {
  const locked = await pool.query('SELECT 1 FROM attempts WHERE key = ANY($1) AND locked_until > now()', [keys])
  if (locked.rowCount) throw new HttpError(429, 'too_many_attempts', 'Trop d’essais, réessayez dans 5 minutes')
}

/** One atomic statement, so two wrong tries at the same time both count. */
export async function countAttempt(key: string, max = MAX_FAILURES): Promise<void> {
  await pool.query(
    `INSERT INTO attempts (key, failures) VALUES ($1, 1)
     ON CONFLICT (key) DO UPDATE SET
       failures     = CASE WHEN attempts.since < now() - $4::interval THEN 1
                           WHEN attempts.failures + 1 >= $2 THEN 0 ELSE attempts.failures + 1 END,
       locked_until = CASE WHEN attempts.since >= now() - $4::interval AND attempts.failures + 1 >= $2
                           THEN now() + $3::interval ELSE attempts.locked_until END,
       since        = CASE WHEN attempts.since < now() - $4::interval THEN now() ELSE attempts.since END`,
    [key, max, LOCK, MEMORY],
  )
}

export const forgetAttempts = (key: string) => pool.query('DELETE FROM attempts WHERE key = $1', [key])
