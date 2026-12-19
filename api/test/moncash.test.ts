import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

// A stand-in for MonCash, giving the answers of its documentation (https://documenter.getpostman.com/view/1199944/UVeJKju3).
// It proves that Kontwa follows the documentation, not that MonCash does.
type Order = { account: string; amount: number; paid: boolean }
const orders = new Map<string, Order>()
let asked = 0
let tokens = 0
let trouble: 'none' | 'refuses' | 'forgets-to-answer' | 'down' | 'wrong-amount' = 'none'

const moncash: Server = createServer((req, res) => {
  let text = ''
  req.on('data', (chunk) => {
    text += chunk
  })
  req.on('end', () => {
    const reply = (status: number, body: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (trouble === 'down') return reply(500, { error: 'INTERNAL_SERVER_ERROR', message: 'down', status: 500 })
    if (req.url === '/oauth/token') {
      tokens++
      const right = req.headers.authorization === `Basic ${Buffer.from('id:secret').toString('base64')}`
      return right ? reply(200, { access_token: 'jwt', token_type: 'bearer', expires_in: 59 }) : reply(401, {})
    }
    if (req.headers.authorization !== 'Bearer jwt') return reply(401, {})
    const { reference, account, amount } = JSON.parse(text)
    const order = orders.get(reference)
    if (req.url === '/V1/InitiatePayment') {
      asked++
      if (trouble === 'refuses') return reply(400, { error: 'BAD_REQUEST', message: 'The account is incorrect', status: 400 })
      if (order) return reply(406, { error: 'NOT_ACCEPTABLE', message: 'This order is already pending', status: 406 })
      orders.set(reference, { account, amount, paid: false })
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
let methodId = 0
const auth = () => ({ Authorization: `Bearer ${token}` })
const ask = (change: object = {}) =>
  request(app)
    .post('/payment-intents')
    .set(auth())
    .send({ methodId, amountCents: 150_000, phone: '3700 1234', clientId: randomUUID(), ...change })
const read = (id: number) => request(app).get(`/payment-intents/${id}`).set(auth())
const unused = async () => (await request(app).get('/payment-intents/unused').query({ methodId }).set(auth())).body.intents
const sell = (intentId: number) =>
  request(app)
    .post('/tickets')
    .set(auth())
    .send({ clientId: randomUUID(), items: [{ productId: 1, quantity: 2 }], payments: [{ methodId, intentId }] })
const customerConfirms = () => {
  for (const order of orders.values()) order.paid = true
}

beforeAll(async () => {
  await new Promise<void>((ready) => moncash.listen(0, '127.0.0.1', ready))
  const { port } = moncash.address() as AddressInfo
  config.moncash = { baseUrl: `http://127.0.0.1:${port}`, clientId: 'id', clientSecret: 'secret', timeoutMs: 2000 }
})
beforeEach(async () => {
  await migrate()
  await seed()
  orders.clear()
  asked = 0
  trouble = 'none'
  vi.spyOn(console, 'error').mockImplementation(() => {})
  token = (await request(app).post('/auth/login').send({ identifier: DEMO_EMAIL, password: DEMO_PASSWORD })).body.token
  methodId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'mobile'`)).rows[0].id
})
afterAll(async () => {
  moncash.close()
  await pool.end()
})

describe('a MonCash payment at the till', () => {
  it('asks the customer’s phone, waits, then pays the ticket', async () => {
    const intent = (await ask()).body
    expect(intent).toMatchObject({ status: 'pending', amountCents: 150_000, provider: 'moncash' })
    expect([...orders]).toEqual([[intent.providerRef, { account: '50937001234', amount: 1500, paid: false }]])
    expect(intent.providerRef).toMatch(/^\d+$/)
    expect((await read(intent.id)).body.status).toBe('pending')
    expect((await sell(intent.id)).body.error.code).toBe('payment_not_accepted')
    customerConfirms()
    expect((await read(intent.id)).body.status).toBe('accepted')
    expect((await sell(intent.id)).status).toBe(201)
    expect((await pool.query('SELECT transaction_id FROM payment_intents')).rows).toEqual([{ transaction_id: '2171920428' }])
    expect(tokens).toBe(1) // one token for all of it
  })

  it('tells the till to ask for a number, and refuses what MonCash cannot take', async () => {
    const methods = (await request(app).get('/payment-methods').set(auth())).body.paymentMethods
    expect(methods.filter((m: { asksPhone: boolean }) => m.asksPhone).map((m: { id: number }) => m.id)).toEqual([methodId])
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
