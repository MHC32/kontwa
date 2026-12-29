import { parseArgs } from 'node:util'
import { emailSchema } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { invite } from './auth.js'

// A founder is never made through the API: whoever took over one founder's account could otherwise give themselves
// the second seat, and approve their own requests. It takes access to the server, which is this command.
// Usage (README): npm run team:founder -- --email hantz@kontwa.ht --name "Hantz"   |   --email … --reset

const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, reset: { type: 'boolean', default: false } } })
const email = emailSchema.parse(values.email)

const { token, expiresAt } = await withTransaction(async (db) => {
  if (values.reset) {
    // A lost phone or password: both start again, and every open session ends.
    const { rows } = await db.query<{ id: number }>(
      `UPDATE team_members SET password_hash = NULL, totp_seed = NULL, totp_enabled_at = NULL, totp_last_window = 0
       WHERE lower(email) = $1 AND role = 'founder' RETURNING id`,
      [email],
    )
    if (!rows[0]) throw new Error(`No founder with the e-mail ${email}`)
    await db.query('DELETE FROM team_sessions WHERE member_id = $1', [rows[0].id])
    return invite(db, rows[0].id)
  }
  const name = values.name?.trim()
  if (!name) throw new Error('Give the founder a name: --name "…"')
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO team_members (email, full_name, role, founder_seat)
     SELECT $1, $2, 'founder', seat FROM unnest(ARRAY[1, 2]::smallint[]) seat
     WHERE seat NOT IN (SELECT founder_seat FROM team_members WHERE founder_seat IS NOT NULL) ORDER BY seat LIMIT 1
     RETURNING id`,
    [email, name],
  )
  if (!rows[0]) throw new Error('There are two founders already')
  return invite(db, rows[0].id)
})

console.log(`Invitation for ${email}, valid until ${new Date(expiresAt).toISOString()}. Shown once, keep it out of any chat or ticket:

  ${token}

Set the password with it (POST /admin/auth/invitation, from the console's site), then sign in: the console asks for the
double authentication before anything else.`)
await pool.end()
