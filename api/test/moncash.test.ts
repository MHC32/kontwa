import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_OWNER_PIN, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { CONSOLE, installTill, resetTeam, teamMember } from './helpers.js'

// A stand-in for MonCash, giving the answers of its documentation (https://documenter.getpostman.com/view/1199944/UVeJKju3).
// It proves that Kontwa follows the documentation, not that MonCash does. Each merchant account has its own keys and token,
// and every order remembers which account asked for it: the money of a shop must never land in another's account.
const ACCOUNTS: Record<string, string> = { 'client-soley:secret-soley-xyz': 'jwt-soley', 'client-lakay:secret-lakay-abc': 'jwt-lakay' }
const KEYS = { clientId: 'client-soley', clientSecret: 'secret-soley-xyz', mode: 'sandbox' }
const OTHER_KEYS = { clientId: 'client-lakay', clientSecret: 'secret-lakay-abc', mode: 'sandbox' }
type Order = { account: string; amount: number; paid: boolean; by: string }
const orders = new Map<string, Order>()
let asked = 0
let tokens = 0
let lives = 0 // calls on the live address
let trouble: 'none' | 'refuses' | 'forgets-to-answer' | 'down' | 'wrong-amount' | 'keys-revoked' | 'not-found' = 'none'

const moncash: Server = createServer((req, res) => {
  let text = ''
  req.on('data', (chunk) => {
    text += chunk
  })
  req.on('end', () => {
    const reply = (status: number, body: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (trouble === 'down') return reply(500, { error: 'INTERNAL_SERVER_ERROR', message: 'down', status: 500 })
    if (trouble === 'not-found') return reply(404, { error: 'NOT_FOUND', status: 404 })
    if (req.url?.startsWith('/live/')) {
      lives++
      req.url = req.url.slice('/live'.length)
    }
    if (req.url === '/oauth/token') {
      tokens++
      if (trouble === 'keys-revoked') return reply(401, { error: 'unauthorized' })
      const basic = Buffer.from(req.headers.authorization?.replace('Basic ', '') ?? '', 'base64').toString()
      const token = ACCOUNTS[basic]
      return token ? reply(200, { access_token: token, token_type: 'bearer', expires_in: 59 }) : reply(401, { error: 'unauthorized' })
    }
    const by = Object.values(ACCOUNTS).find((token) => req.headers.authorization === `Bearer ${token}`)
    if (!by) return reply(401, {})
    const { reference, account, amount } = JSON.parse(text)
    const order = orders.get(reference)
    if (order && order.by !== by) return reply(403, { error: 'FORBIDDEN', message: 'Transaction not found', status: 403 })
    if (req.url === '/V1/InitiatePayment') {
      asked++
      if (trouble === 'refuses') return reply(400, { error: 'BAD_REQUEST', message: 'The account is incorrect', status: 400 })
      if (order) return reply(406, { error: 'NOT_ACCEPTABLE', message: 'This order is already pending', status: 406 })
      orders.set(reference, { account, amount, paid: false, by })
      if (trouble === 'forgets-to-answer') return req.socket.destroy()
      return reply(201, { mode: 'sandbox', reference, message: 'pending', transactionId: null, status: 201 })
    }
    if (!order) return reply(403, { error: 'FORBIDDEN', message: 'Transaction not found', status: 403 })
    if (!order.paid) return reply(201, { mode: 'sandbox', reference, message: 'pending', transactionId: '217', status: 201 })
    const paid = trouble === 'wrong-amount' ? 1 : order.amount
    return reply(200, { mode: 'sandbox', reference, amount: paid, message: 'successful', transactionId: '2171920428', account, status: 200 })
  })
})

const app = createApp()
let token = ''
let ownerToken = ''
let methodId = 0
const auth = () => ({ Authorization: `Bearer ${token}` })
const owner = () => ({ Authorization: `Bearer ${ownerToken}` })
const login = async (identifier: string, password = DEMO_PASSWORD) =>
  (await request(app).post('/auth/login').send({ identifier, password })).body.token as string
const connect = (keys: object = KEYS, as = owner()) => request(app).put('/settings/moncash').set(as).send(keys)
const accountOf = (as = owner()) => request(app).get('/settings/moncash').set(as)
const ask = (change: object = {}, as = auth()) =>
  request(app)
    .post('/payment-intents')
    .set(as)
    .send({ methodId, amountCents: 150_000, phone: '3700 1234', clientId: randomUUID(), ...change })
const read = (id: number) => request(app).get(`/payment-intents/${id}`).set(auth())
const cancel = (id: number) => request(app).post(`/payment-intents/${id}/cancel`).set(auth())
const unused = async () => (await request(app).get('/payment-intents/unused').query({ methodId }).set(auth())).body.intents
const sell = (intentId: number) =>
  request(app)
    .post('/tickets')
    .set(auth())
    .send({ clientId: randomUUID(), items: [{ productId: 1, quantity: 2 }], payments: [{ methodId, intentId }] })
const customerConfirms = () => {
  for (const order of orders.values()) order.paid = true
}
const methods = async (as = auth()) =>
  (await request(app).get('/payment-methods').set(as)).body.paymentMethods as Array<{ id: number; kind: string; asksPhone: boolean }>

beforeAll(async () => {
  await new Promise<void>((ready) => moncash.listen(0, '127.0.0.1', ready))
  const { port } = moncash.address() as AddressInfo
  config.moncash = { urls: { sandbox: `http://127.0.0.1:${port}`, live: `http://127.0.0.1:${port}/live` }, timeoutMs: 2000 }
})
beforeEach(async () => {
  await migrate()
  await seed()
  orders.clear()
  asked = 0
  trouble = 'none'
  lives = 0
  config.mobileSimulator = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
  token = await login(DEMO_EMAIL)
  ownerToken = await login(DEMO_OWNER_EMAIL)
  methodId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'mobile'`)).rows[0].id
  expect((await connect()).status).toBe(200)
  tokens = 0
})
afterAll(async () => {
  moncash.close()
  await pool.end()
})

describe('a MonCash payment at the till', () => {
  it('asks the customer’s phone, waits, then pays the ticket', async () => {
    const intent = (await ask()).body
    expect(intent).toMatchObject({ status: 'pending', amountCents: 150_000, provider: 'moncash' })
    expect([...orders]).toEqual([[intent.providerRef, { account: '50937001234', amount: 1500, paid: false, by: 'jwt-soley' }]])
    expect(intent.providerRef).toMatch(/^\d+$/)
    expect((await read(intent.id)).body.status).toBe('pending')
    expect((await sell(intent.id)).body.error.code).toBe('payment_not_accepted')
    customerConfirms()
    expect((await read(intent.id)).body.status).toBe('accepted')
    expect((await sell(intent.id)).status).toBe(201)
    expect((await read(intent.id)).body.transactionId).toBe('2171920428')
    expect(tokens).toBe(1) // one token for all of it
  })

  it('tells the till to ask for a number, and refuses what MonCash cannot take', async () => {
    expect((await methods()).filter((m) => m.asksPhone).map((m) => m.id)).toEqual([methodId])
    expect((await ask({ phone: undefined })).body.error.code).toBe('phone_required')
    expect((await ask({ phone: '+13055550101' })).body.error.code).toBe('phone_required')
    expect((await ask({ amountCents: 150_050 })).body.error.code).toBe('whole_amount_only')
    expect(asked).toBe(0)
  })

  it('asks once when the till repeats itself', async () => {
    const clientId = randomUUID()
    const [first, second] = await Promise.all([ask({ clientId }), ask({ clientId })])
    expect(first.body.id).toBe(second.body.id)
    expect(orders.size).toBe(1)
    expect((await ask({ clientId, amountCents: 100 })).body.error.code).toBe('client_id_reused')
  })

  it('closes a request MonCash refused', async () => {
    trouble = 'refuses'
    expect((await ask()).body.status).toBe('declined')
  })

  it('never takes a silence for a refusal', async () => {
    trouble = 'forgets-to-answer'
    const intent = (await ask()).body
    expect(intent.status).toBe('pending')
    trouble = 'down'
    expect((await read(intent.id)).body.status).toBe('pending')
    trouble = 'none'
    customerConfirms()
    expect((await read(intent.id)).body.status).toBe('accepted')
  })

  it('does not accept another amount than the one asked', async () => {
    const intent = (await ask()).body
    customerConfirms()
    trouble = 'wrong-amount'
    expect((await read(intent.id)).status).toBe(409)
    expect((await pool.query('SELECT status FROM payment_intents')).rows).toEqual([{ status: 'pending' }])
  })

  it('finds the money of a customer who confirmed after the seller gave up', async () => {
    const intent = (await ask()).body
    expect(await unused()).toEqual([])
    customerConfirms()
    expect(await unused()).toMatchObject([{ id: intent.id, amountCents: 150_000 }])
    expect((await sell(intent.id)).status).toBe(201)
    expect(await unused()).toEqual([])
  })
})

describe('the MonCash account of a business', () => {
  it('is connected once MonCash gives a token for its keys, and never gives the secret back', async () => {
    const state = (await accountOf()).body
    expect(state).toMatchObject({ connected: true, mode: 'sandbox', secretEnd: 'xyz', connectedBy: 'Patronne Démo' })
    expect(Date.now() - new Date(state.verifiedAt).getTime()).toBeLessThan(60_000)
    for (const res of [await accountOf(), await connect()]) {
      expect(res.text).not.toContain(KEYS.clientSecret)
      expect(res.text).not.toContain(KEYS.clientId)
      expect(Object.keys(res.body).sort()).toEqual(['connected', 'connectedBy', 'mode', 'secretEnd', 'verifiedAt'])
    }
    // Sealed in the table: neither the secret nor any piece of it in clear.
    const { rows } = await pool.query<{ sealed: Buffer }>('SELECT secret_sealed AS sealed FROM moncash_accounts')
    expect(rows[0]!.sealed.includes(Buffer.from(KEYS.clientSecret))).toBe(false)
    expect(rows[0]!.sealed.includes(Buffer.from('secret-soley'))).toBe(false)
  })

  it('saves nothing MonCash refuses, nor when MonCash does not answer, and keeps the keys already there', async () => {
    const refused = await connect({ ...OTHER_KEYS, clientSecret: 'wrong' })
    expect(refused.status).toBe(422)
    expect(refused.body.error).toEqual({ code: 'moncash_refused', message: 'MonCash a refusé ces clés. Vérifiez-les dans votre espace marchand.' })
    trouble = 'down'
    expect((await connect(OTHER_KEYS)).body.error.code).toBe('moncash_unreachable')
    trouble = 'none'
    expect((await accountOf()).body.secretEnd).toBe('xyz')
    await request(app).delete('/settings/moncash').set(owner())
    expect((await connect({ ...KEYS, clientSecret: 'wrong' })).status).toBe(422)
    expect((await accountOf()).body).toEqual({ connected: false })
  })

  it('changes keys: the next requests go to the new account, the old ones are never asked to it', async () => {
    const before = (await ask()).body
    expect((await connect(OTHER_KEYS)).body.secretEnd).toBe('abc')
    const after = (await ask()).body
    expect(orders.get(before.providerRef)?.by).toBe('jwt-soley')
    expect(orders.get(after.providerRef)?.by).toBe('jwt-lakay')
    customerConfirms()
    expect((await read(before.id)).body.status).toBe('pending') // the new account never heard of it: not counted as unknown either
    expect((await read(after.id)).body.status).toBe('accepted')
  })

  it('cut: the keys are erased, the button leaves the tills, paid sales stay', async () => {
    const paid = (await ask()).body
    customerConfirms()
    await read(paid.id)
    expect((await sell(paid.id)).status).toBe(201)
    config.mobileSimulator = false // as in production
    expect((await request(app).delete('/settings/moncash').set(owner())).status).toBe(204)
    expect(await pool.query('SELECT 1 FROM moncash_accounts')).toMatchObject({ rowCount: 0 })
    expect((await methods()).map((m) => m.kind)).not.toContain('mobile')
    const refused = await ask()
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('moncash_not_connected')
    expect((await pool.query('SELECT 1 FROM payments WHERE intent_id = $1', [paid.id])).rowCount).toBe(1)
    expect((await pool.query('SELECT status FROM payment_intents WHERE id = $1', [paid.id])).rows).toEqual([{ status: 'accepted' }])
  })

  it('is the owner’s alone, not even a manager’s', async () => {
    for (const role of ['seller', 'manager']) {
      await pool.query('UPDATE employees SET role = $1 WHERE email = $2', [role, DEMO_EMAIL])
      expect((await accountOf(auth())).status, role).toBe(403)
      expect((await connect(OTHER_KEYS, auth())).status, role).toBe(403)
      expect((await request(app).delete('/settings/moncash').set(auth())).status, role).toBe(403)
    }
    expect((await accountOf()).body.secretEnd).toBe('xyz')
  })

  it('never writes the keys in a log', async () => {
    const said: unknown[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void said.push(...args))
    }
    await connect({ ...OTHER_KEYS, clientSecret: 'wrong-secret-123' })
    await connect({ clientId: KEYS.clientId, clientSecret: 12 }) // refused by the schema
    await connect(OTHER_KEYS)
    trouble = 'down'
    await connect(KEYS)
    await read((await ask()).body.id)
    trouble = 'none'
    const text = said.map((part) => (part instanceof Error ? `${part.message} ${part.stack} ${String(part.cause)}` : JSON.stringify(part))).join(' ')
    for (const secret of [KEYS.clientSecret, OTHER_KEYS.clientSecret, 'wrong-secret-123']) expect(text).not.toContain(secret)
  })
})

describe('two businesses, two MonCash accounts', () => {
  it('each sale asks the account of its own business', async () => {
    const signup = await request(app)
      .post('/auth/signup')
      .send({ storeName: 'Lakay', fullName: 'Rose Lakay', email: 'rose@lakay.test', password: 'mot-de-passe-lakay' })
    expect(signup.status).toBe(201)
    const lakay = { Authorization: `Bearer ${await login('rose@lakay.test', 'mot-de-passe-lakay')}` }
    expect((await methods(lakay)).find((m) => m.kind === 'mobile')?.asksPhone).toBe(false) // the simulator, until connected
    expect((await accountOf(lakay)).body).toEqual({ connected: false })
    expect((await connect(OTHER_KEYS, lakay)).status).toBe(200)
    const lakayMethod = (await methods(lakay)).find((m) => m.kind === 'mobile')!
    expect(lakayMethod.asksPhone).toBe(true)

    const soley = (await ask()).body
    const theirs = (await ask({ methodId: lakayMethod.id }, lakay)).body
    expect(orders.get(soley.providerRef)?.by).toBe('jwt-soley')
    expect(orders.get(theirs.providerRef)?.by).toBe('jwt-lakay')
    expect((await accountOf()).body.secretEnd).toBe('xyz') // each its own
    expect((await accountOf(lakay)).body.secretEnd).toBe('abc')
    expect((await request(app).get(`/payment-intents/${theirs.id}`).set(auth())).status).toBe(404) // and never the other's request
  })
})

describe('what the till reads of a request', () => {
  it('says until when to wait, from the request’s creation', async () => {
    const intent = (await ask()).body
    const { rows } = await pool.query<{ created: Date }>('SELECT created_at AS created FROM payment_intents WHERE id = $1', [intent.id])
    expect(new Date(intent.expiresAt).getTime() - rows[0]!.created.getTime()).toBe(10 * 60_000)
    expect(intent.transactionId).toBeNull()
    expect((await read(intent.id)).body.expiresAt).toBe(intent.expiresAt)
  })

  it('cancels a request still waiting; money that comes later is still counted and offered again', async () => {
    const intent = (await ask()).body
    const cancelled = await cancel(intent.id)
    expect(cancelled.status).toBe(200)
    expect(cancelled.body).toMatchObject({ id: intent.id, status: 'cancelled', transactionId: null })
    expect((await sell(intent.id)).body.error.code).toBe('payment_not_accepted')
    expect((await cancel(intent.id)).body.status).toBe('cancelled') // twice is fine
    customerConfirms()
    expect(await unused()).toMatchObject([{ id: intent.id, status: 'accepted', transactionId: '2171920428' }])
    const { rows } = await pool.query('SELECT cancelled_at IS NOT NULL AS was FROM payment_intents WHERE id = $1', [intent.id])
    expect(rows).toEqual([{ was: true }]) // it is known that the seller had given up
    expect((await sell(intent.id)).status).toBe(201)
  })

  it('does not cancel a request the customer has just paid: the till learns it is paid', async () => {
    const intent = (await ask()).body
    customerConfirms()
    expect((await cancel(intent.id)).body).toMatchObject({ status: 'accepted', transactionId: '2171920428' })
    expect((await cancel(999_999)).status).toBe(404)
  })
})

describe('the support view of the Kontwa team', () => {
  it('never shows the MonCash account', async () => {
    await resetTeam()
    const support = await teamMember('support', 'Kervens Louis')
    const opened = await request(app)
      .post('/admin/businesses/1/support')
      .set({ Cookie: support.cookie, Origin: CONSOLE })
      .send({ reason: 'Le commerçant a appelé pour son bouton MonCash.' })
    const view = (path: string) => request(app).get(`/admin/support/${opened.body.id}/view${path}`).set('Cookie', support.cookie)
    const hidden = await view('/settings/moncash')
    expect(hidden.status).toBe(404)
    expect(hidden.body.error.code).toBe('not_in_support_view')
    for (const path of ['/me', '/stores', '/store/payment-methods', '/settings/receipt', '/settings/rights', '/settings/cards', '/devices']) {
      const res = await view(path)
      expect(res.status, path).toBe(200)
      for (const piece of [KEYS.clientId, KEYS.clientSecret, 'xyz', 'secretEnd']) expect(res.text, path).not.toContain(piece)
    }
  })
})

describe('what could stop the owner, or fool them', () => {
  it('cuts or changes the keys even when MonCash answers strangely about an open request', async () => {
    await ask()
    customerConfirms()
    trouble = 'wrong-amount'
    expect((await connect(KEYS)).status).toBe(200)
    expect((await request(app).delete('/settings/moncash').set(owner())).status).toBe(204)
  })

  it('takes new keys when the old ones can no longer be read (ENCRYPTION_KEY lost)', async () => {
    const key = config.encryptionKey
    config.encryptionKey = Buffer.alloc(32, 7)
    try {
      expect((await ask()).body.error.code).toBe('moncash_keys_unreadable')
      expect((await connect(KEYS)).status).toBe(200)
      expect((await ask()).body.status).toBe('pending')
    } finally {
      config.encryptionKey = key
    }
  })

  it('gives the button another name when the owner already has a method called MonCash', async () => {
    await request(app)
      .post('/auth/signup')
      .send({ storeName: 'Lakay', fullName: 'Rose Lakay', email: 'rose@lakay.test', password: 'mot-de-passe-lakay' })
    const lakay = { Authorization: `Bearer ${await login('rose@lakay.test', 'mot-de-passe-lakay')}` }
    const { rows } = await pool.query<{ id: number }>(`SELECT store_id AS id FROM employees WHERE email = 'rose@lakay.test'`)
    // A shop of before: no mobile money, and a method of its own named MonCash, already on its tickets.
    await pool.query(`UPDATE payment_methods SET kind = 'other', name = 'MONCASH' WHERE store_id = $1 AND kind = 'mobile'`, [rows[0]!.id])
    expect((await connect(OTHER_KEYS, lakay)).status).toBe(200)
    const mobile = (await methods(lakay)).filter((m) => m.kind === 'mobile')
    expect(mobile).toMatchObject([{ name: 'MonCash direct', asksPhone: true }])
  })

  it('is not changed with an owner PIN typed on a till', async () => {
    const till = await installTill(1)
    const pin = (await request(app).post('/auth/pin').send({ device: till, pin: DEMO_OWNER_PIN })).body.token
    const atTill = { Authorization: `Bearer ${pin}` }
    expect((await accountOf(atTill)).body.error.code).toBe('office_only')
    expect((await connect(OTHER_KEYS, atTill)).status).toBe(403)
    expect((await request(app).delete('/settings/moncash').set(atTill)).status).toBe(403)
    expect((await accountOf()).body.secretEnd).toBe('xyz')
  })

  it('real payments go to the live address; a wrong address is not called refused keys', async () => {
    const live = await connect({ ...KEYS, mode: 'live' })
    expect(live.body).toMatchObject({ connected: true, mode: 'live' })
    expect(lives).toBe(1)
    await ask()
    expect(lives).toBe(3) // its own token, then the request
    trouble = 'not-found'
    expect((await connect(KEYS)).body.error.code).toBe('moncash_unreachable')
  })

  it('declines a request whose keys MonCash refuses, but never a repeated one that may have gone through', async () => {
    const clientId = randomUUID()
    const first = (await ask({ clientId })).body
    expect(first.status).toBe('pending')
    await connect(KEYS) // same keys, saved again: a new client, without a token
    trouble = 'keys-revoked'
    const again = await ask({ clientId })
    expect(again.body.error.code).toBe('moncash_keys_refused')
    expect((await pool.query('SELECT status FROM payment_intents WHERE id = $1', [first.id])).rows).toEqual([{ status: 'pending' }])
    const fresh = await ask()
    expect(fresh.body.error.code).toBe('moncash_keys_refused')
    expect((await pool.query('SELECT status FROM payment_intents WHERE id <> $1', [first.id])).rows).toEqual([{ status: 'declined' }])
  })
})
