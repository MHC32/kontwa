import { generateKeyPairSync } from 'node:crypto'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool, withTransaction } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { notify } from '../src/notifications.js'
import { createSender, PUSH_CHANNEL, type PushMessage, pushNotification } from '../src/push.js'

const app = createApp()
const OWNER = 'owner-browser-token-000000'
const SELLER = 'seller-phone-token-0000000'

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const register = async (session: string, token: string) =>
  request(app)
    .put('/push-tokens')
    .set({ Authorization: `Bearer ${session}`, 'X-Store-Id': '1' })
    .send({ token })

/** Writes a notification and pushes it, as the server does when Postgres tells it. */
async function push(minRole: 'seller' | 'manager', gone: string[] = []) {
  await notify(pool, { storeId: 1, kind: 'refund', text: 'Remboursement de 75,00 HTG', minRole })
  const { rows } = await pool.query<{ id: number }>('SELECT max(id) AS id FROM notifications')
  const sent: Array<[string, PushMessage]> = []
  const send = async (token: string, message: PushMessage) => {
    sent.push([token, message])
    return gone.includes(token) ? 'gone' : 'sent'
  }
  await pushNotification(rows[0]!.id, send as never)
  await pushNotification(rows[0]!.id, send as never) // a second server told of the same one
  return sent
}

beforeEach(async () => {
  await migrate()
  await seed()
})
afterAll(() => pool.end())

it('reaches those who would see it on the bell, once, with the name of the shop', async () => {
  expect((await register(await login(DEMO_OWNER_EMAIL), OWNER)).status).toBe(204)
  await register(await login(DEMO_EMAIL), SELLER)

  const refund = await push('manager')
  expect(refund.map(([token]) => token)).toEqual([OWNER])
  expect(refund[0]![1]).toMatchObject({ title: expect.stringMatching(/\w/), body: 'Remboursement de 75,00 HTG', data: { kind: 'refund' } })
  expect((await push('seller')).map(([token]) => token).sort()).toEqual([OWNER, SELLER])

  await pool.query(`UPDATE employees SET status = 'inactive', pin_hmac = NULL WHERE email = $1`, [DEMO_EMAIL])
  expect((await push('seller')).map(([token]) => token)).toEqual([OWNER])
})

it('a shared phone follows the last person who opened the till; a dead one is forgotten', async () => {
  const owner = await login(DEMO_OWNER_EMAIL)
  const seller = await login(DEMO_EMAIL)
  await register(owner, SELLER)
  await register(seller, SELLER)
  expect(await push('manager')).toEqual([])

  expect(await push('seller', [SELLER])).toHaveLength(1)
  expect(await push('seller')).toEqual([])

  // Nobody makes someone else's phone silent.
  await register(owner, OWNER)
  const forget = (session: string) => request(app).post('/push-tokens/forget').set('Authorization', `Bearer ${session}`).send({ token: OWNER })
  await forget(seller)
  expect(await push('seller')).toHaveLength(1)
  await forget(owner)
  expect(await push('seller')).toEqual([])
})

it('Postgres tells the server at the commit, never after a rollback', async () => {
  const client = await pool.connect()
  const heard = vi.fn()
  client.on('notification', heard)
  await client.query(`LISTEN ${PUSH_CHANNEL}`)
  const say = (text: string, fail: boolean) =>
    withTransaction(async (db) => {
      await notify(db, { storeId: 1, kind: 'refund', text, minRole: 'manager' })
      if (fail) throw new Error('the sale fails')
    })
  await expect(say('annulée', true)).rejects.toThrow('the sale fails')
  await say('faite', false)
  await vi.waitFor(async () => {
    await client.query('SELECT 1')
    expect(heard).toHaveBeenCalledTimes(1)
  })
  client.release(true)
})

it('signs in to Google once, sends to Firebase, and tells a removed app from a failure', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = {
    project_id: 'demo',
    client_email: 'push@demo.test',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    token_uri: 'https://oauth.test/token',
  }
  const statuses = [200, 404, 503]
  const call = vi.fn(async (url: string, init: RequestInit) => {
    if (url !== key.token_uri) return new Response('{}', { status: statuses.shift()! })
    const claims = jwt.verify((init.body as URLSearchParams).get('assertion')!, publicKey, { algorithms: ['RS256'], audience: key.token_uri })
    expect(claims).toMatchObject({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    return Response.json({ access_token: 'access', expires_in: 3600 })
  })
  const send = createSender(key, call as never)
  const message = { title: 'Boutik', body: 'Riz : plus que 3', data: { kind: 'low_stock' } }
  expect(await send(SELLER, message)).toBe('sent')
  expect(await send(SELLER, message)).toBe('gone')
  await expect(send(SELLER, message)).rejects.toThrow('503')

  const sends = call.mock.calls.filter(([url]) => url !== key.token_uri)
  expect(call.mock.calls.length - sends.length).toBe(1)
  expect(sends[0]![0]).toBe('https://fcm.googleapis.com/v1/projects/demo/messages:send')
  expect(JSON.parse(String(sends[0]![1].body)).message).toMatchObject({
    token: SELLER,
    notification: { title: 'Boutik' },
    data: { kind: 'low_stock' },
  })
})
