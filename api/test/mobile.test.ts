import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { signDecision } from '../src/payments/mobile.js'

const app = createApp()
let token = ''
let mobileId = 0
const auth = () => ({ Authorization: `Bearer ${token}` })

// Riz 5 lb x2 = 1 500 HTG, paid with the mobile money method.
const items = [{ productId: 1, quantity: 2 }]
const newIntent = (amountCents = 150_000) => request(app).post('/payment-intents').set(auth()).send({ methodId: mobileId, amountCents })
const decide = (providerRef: string, status: string, amountCents = 150_000, signature = signDecision(providerRef, status, amountCents)) =>
  request(app).post('/provider/mobile/callback').send({ providerRef, status, amountCents, signature })
const sell = (intentId: number, clientId = randomUUID()) =>
  request(app)
    .post('/tickets')
    .set(auth())
    .send({ clientId, items, payments: [{ methodId: mobileId, intentId }] })
const accepted = async () => {
  const intent = (await newIntent()).body
  await decide(intent.providerRef, 'accepted')
  return intent
}

beforeEach(async () => {
  config.mobileSimulator = true
  await migrate()
  await seed()
  token = (await request(app).post('/auth/login').send({ identifier: DEMO_EMAIL, password: DEMO_PASSWORD })).body.token
  mobileId = (await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'mobile'`)).rows[0]!.id
})

afterAll(() => pool.end())

describe('mobile money payment', () => {
  it('starts pending, then follows the provider answer', async () => {
    const created = await newIntent()
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ status: 'pending', amountCents: 150_000 })
    expect((await decide(created.body.providerRef, 'accepted')).status).toBe(200)
    const read = await request(app).get(`/payment-intents/${created.body.id}`).set(auth())
    expect(read.body.status).toBe('accepted')
  })

  it('sells once the payment is accepted', async () => {
    const res = await sell((await accepted()).id)
    expect(res.status).toBe(201)
    expect(res.body.payments).toMatchObject([{ kind: 'mobile', amountCents: 150_000, status: 'accepted' }])
  })

  it('refuses to sell on a pending or declined payment, and nothing is sold', async () => {
    const pending = (await newIntent()).body
    expect((await sell(pending.id)).body.error.code).toBe('payment_not_accepted')
    await decide(pending.providerRef, 'declined')
    const res = await sell(pending.id)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('payment_not_accepted')
    expect(Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count)).toBe(0)
  })

  it('one accepted payment pays one ticket only', async () => {
    const intent = await accepted()
    await sell(intent.id)
    const res = await sell(intent.id)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('payment_already_used')
  })

  it('resending the same sale is still a replay, not a reuse', async () => {
    const intent = await accepted()
    const clientId = randomUUID()
    const first = await sell(intent.id, clientId)
    const again = await sell(intent.id, clientId)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
  })

  it('refuses a payment amount different from the ticket', async () => {
    const intent = (await newIntent(100_000)).body
    await decide(intent.providerRef, 'accepted', 100_000)
    expect((await sell(intent.id)).body.error.code).toBe('amount_insufficient')
  })

  it('requires an intent for mobile money, not a typed amount', async () => {
    const res = await request(app)
      .post('/tickets')
      .set(auth())
      .send({ clientId: randomUUID(), items, payments: [{ methodId: mobileId, amountCents: 150_000 }] })
    expect(res.status).toBe(400)
  })
})

describe('provider callback', () => {
  it('rejects a bad signature and changes nothing', async () => {
    const intent = (await newIntent()).body
    expect((await decide(intent.providerRef, 'accepted', 150_000, 'f'.repeat(64))).status).toBe(401)
    expect((await decide(intent.providerRef, 'accepted', 150_000, 'short')).status).toBe(401)
    expect((await request(app).get(`/payment-intents/${intent.id}`).set(auth())).body.status).toBe('pending')
  })

  it('is safe to receive twice, and refuses a contradicting answer', async () => {
    const intent = (await newIntent()).body
    expect((await decide(intent.providerRef, 'accepted')).status).toBe(200)
    expect((await decide(intent.providerRef, 'accepted')).status).toBe(200)
    expect((await decide(intent.providerRef, 'declined')).status).toBe(409)
  })

  it('refuses an answer for another amount', async () => {
    const intent = (await newIntent()).body
    expect((await decide(intent.providerRef, 'accepted', 1)).status).toBe(409)
  })

  it('answers 404 for an unknown reference', async () => {
    expect((await decide('SIM-unknown', 'accepted')).status).toBe(404)
  })
})

describe('without a MonCash account', () => {
  it('the simulator answers outside production, and the till may cancel', async () => {
    const methods = (await request(app).get('/payment-methods').set(auth())).body.paymentMethods
    expect(methods.find((m: { kind: string }) => m.kind === 'mobile')).toMatchObject({ id: mobileId, asksPhone: false })
    const intent = (await newIntent()).body
    expect(intent).toMatchObject({ provider: 'simulator', transactionId: null })
    expect((await request(app).post(`/payment-intents/${intent.id}/cancel`).set(auth())).body.status).toBe('cancelled')
    // A signed answer that comes later is still counted: the money was received.
    expect((await decide(intent.providerRef, 'declined')).status).toBe(200)
    expect((await decide(intent.providerRef, 'accepted')).status).toBe(200)
    expect((await request(app).get(`/payment-intents/${intent.id}`).set(auth())).body.status).toBe('accepted')
  })

  it('in production, MonCash is not offered, and a request is refused with a clear message', async () => {
    config.mobileSimulator = false
    const methods = (await request(app).get('/payment-methods').set(auth())).body.paymentMethods
    expect(methods.map((m: { kind: string }) => m.kind)).not.toContain('mobile')
    const res = await newIntent()
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('moncash_not_connected')
    expect(Number((await pool.query('SELECT count(*) FROM payment_intents')).rows[0].count)).toBe(0)
  })
})
