import { readFileSync } from 'node:fs'
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import pg from 'pg'
import { z } from 'zod'
import { authOf } from './auth.js'
import { config } from './config.js'
import { CUSTOMER_CHANNEL } from './customer-phones.js'
import { pool } from './db/pool.js'

/** Postgres delivers it when the transaction commits, and never when it rolls back. */
export const PUSH_CHANNEL = 'kontwa_push'

const keySchema = z.object({ project_id: z.string(), client_email: z.string(), private_key: z.string(), token_uri: z.url() })
type Key = z.infer<typeof keySchema>
/** `tag`: two messages with the same one show as one. */
export type PushMessage = { title: string; body: string; data: Record<string, string>; tag?: string }
/** Whether the phone is still there: a token nobody answers for is forgotten. */
export type Send = (token: string, message: PushMessage) => Promise<'sent' | 'gone'>

/**
 * Firebase's HTTP v1 API, for Android and browsers alike. Two calls and a signature: the jsonwebtoken already here is enough,
 * without the admin SDK and everything it brings.
 */
export function createSender(key: Key, call: typeof fetch = fetch): Send {
  let access: { token: string; until: number } | null = null
  async function accessToken(): Promise<string> {
    if (access && access.until > Date.now()) return access.token
    const assertion = jwt.sign({ scope: 'https://www.googleapis.com/auth/firebase.messaging' }, key.private_key, {
      algorithm: 'RS256',
      issuer: key.client_email,
      audience: key.token_uri,
      expiresIn: '1h',
    })
    const response = await call(key.token_uri, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`Push: Google refused the key (${response.status})`)
    const answer = z.object({ access_token: z.string(), expires_in: z.number() }).parse(await response.json())
    access = { token: answer.access_token, until: Date.now() + (answer.expires_in - 60) * 1000 }
    return access.token
  }

  return async (token, { title, body, data, tag }) => {
    const response = await call(`https://fcm.googleapis.com/v1/projects/${key.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data,
          android: { priority: 'HIGH', notification: { channel_id: 'shop', tag } },
          webpush: { headers: { Urgency: 'high' } },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 404) return 'gone' // UNREGISTERED: the app was removed, or the permission taken back
    if (!response.ok) throw new Error(`Push: Firebase answered ${response.status}`)
    return 'sent'
  }
}

/** Sends to these tokens and forgets the dead ones. One that fails never stops the others. */
export async function sendAll(tokens: string[], message: PushMessage, send: Send): Promise<string[]> {
  const gone: string[] = []
  await Promise.all(
    tokens.map(async (token) => {
      try {
        if ((await send(token, message)) === 'gone') gone.push(token)
      } catch (error) {
        console.error((error as Error).message)
      }
    }),
  )
  return gone
}

/** Who sees it is asked now, not when it was written: a role, a shop or a till may have changed since. The same rule as the bell. */
export async function pushNotification(id: number, send: Send): Promise<void> {
  const claimed = await pool.query<{ kind: string; text: string; shop: string }>(
    `UPDATE notifications n SET pushed_at = now() FROM stores s WHERE n.id = $1 AND n.pushed_at IS NULL AND s.id = n.store_id
     RETURNING n.kind, n.text, s.name AS shop`,
    [id],
  )
  const notice = claimed.rows[0]
  if (!notice) return
  const { rows } = await pool.query<{ token: string }>(
    `SELECT t.token FROM notifications n
     JOIN stores s ON s.id = n.store_id
     JOIN employees e ON e.business_id = s.business_id AND e.status = 'active'
     JOIN push_tokens t ON t.employee_id = e.id AND (t.store_id IS NULL OR t.store_id = n.store_id)
     LEFT JOIN devices d ON d.id = t.device_id
     WHERE n.id = $1 AND d.blocked_at IS NULL
       AND (e.role = 'owner' OR n.min_role = 'seller' OR n.min_role = e.role)
       AND (e.role = 'owner' OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = s.id))`,
    [id],
  )
  const gone = await sendAll(
    rows.map((r) => r.token),
    { title: notice.shop, body: notice.text, data: { kind: notice.kind } },
    send,
  )
  if (gone.length) await pool.query('DELETE FROM push_tokens WHERE token = ANY($1)', [gone])
}

const customerMessage = z.object({ customerId: z.number(), phoneId: z.number().optional(), tag: z.string(), text: z.string() })

/** A purchase, or the account taken to another phone: told to the customer, with the name of the shop. */
// ponytail: two servers would both send it, and the tag shows them as one; a table like the shop's when that is not enough.
export async function pushToCustomer(payload: string, send: Send): Promise<void> {
  const { customerId, phoneId, tag, text } = customerMessage.parse(JSON.parse(payload))
  const { rows } = await pool.query<{ token: string; shop: string }>(
    `SELECT p.push_token AS token, b.name AS shop FROM customers c JOIN businesses b ON b.id = c.business_id
     JOIN customer_phones p ON p.id = coalesce($2, (SELECT phone_id FROM customer_phone_links WHERE customer_id = c.id))
     WHERE c.id = $1 AND p.push_token IS NOT NULL`,
    [customerId, phoneId ?? null],
  )
  const phone = rows[0]
  if (!phone) return
  const gone = await sendAll([phone.token], { title: phone.shop, body: text, data: { kind: 'customer' }, tag }, send)
  if (gone.length) await pool.query('UPDATE customer_phones SET push_token = NULL WHERE push_token = $1', [phone.token])
}

/** Listens for as long as the server runs. Without a key nothing is sent: the bell in the screens still tells everything. */
export function startPush(): void {
  if (!config.firebaseKeyFile) return
  const send = createSender(keySchema.parse(JSON.parse(readFileSync(config.firebaseKeyFile, 'utf8'))))
  const push = (id: number) => pushNotification(id, send).catch((error) => console.error(error))
  const tell = (payload: string) => pushToCustomer(payload, send).catch((error) => console.error(error))
  const listen = async () => {
    const client = new pg.Client({ connectionString: config.databaseUrl })
    let retried = false
    const again = () => {
      if (retried) return
      retried = true
      client.end().catch(() => {})
      setTimeout(listen, 5000).unref()
    }
    client.on('error', again)
    client.on('end', again)
    client.on('notification', ({ channel, payload = '' }) => (channel === CUSTOMER_CHANNEL ? tell(payload) : push(Number(payload))))
    try {
      await client.connect()
      await client.query(`LISTEN ${PUSH_CHANNEL}; LISTEN ${CUSTOMER_CHANNEL}`)
      // What was written while nobody listened. Older than that, a push would only confuse: the bell has it.
      const { rows } = await client.query<{ id: number }>(
        `SELECT id FROM notifications WHERE pushed_at IS NULL AND created_at > now() - interval '10 minutes'`,
      )
      for (const { id } of rows) push(id)
    } catch (error) {
      console.error(error)
      again()
    }
  }
  listen()
}

export const pushRouter = Router()

const tokenBody = z.object({ token: z.string().min(20).max(4096) })

// Sent at each opening of the till: a shared phone belongs to whoever typed their PIN last, and only follows their rights.
pushRouter.put('/push-tokens', async (req, res) => {
  const { employeeId, storeId, deviceId } = authOf(res.locals)
  await pool.query(
    `INSERT INTO push_tokens (token, employee_id, store_id, device_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (token) DO UPDATE SET employee_id = $2, store_id = $3, device_id = $4, created_at = now()`,
    [tokenBody.parse(req.body).token, employeeId, deviceId === null ? null : storeId, deviceId],
  )
  res.status(204).end()
})

// In the body, not the address: addresses end up in logs.
pushRouter.post('/push-tokens/forget', async (req, res) => {
  await pool.query('DELETE FROM push_tokens WHERE token = $1 AND employee_id = $2', [tokenBody.parse(req.body).token, authOf(res.locals).employeeId])
  res.status(204).end()
})
