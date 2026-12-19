import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
const [CASH, CARD, MOBILE] = [1, 2, 3]
let owner = ''
let seller = ''
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string

const list = async () => (await request(app).get('/store/payment-methods').set(as(owner))).body.paymentMethods
const atTill = async () => (await request(app).get('/payment-methods').set(as(seller))).body.paymentMethods.map((m: { name: string }) => m.name)
const create = (body: object, token = owner) => request(app).post('/store/payment-methods').set(as(token)).send(body)
const update = (id: number, over: object, token = owner) =>
  request(app)
    .put(`/store/payment-methods/${id}`)
    .set(as(token))
    .send({ name: 'Moyen', active: true, roundingStepCents: null, roundingRule: 'nearest', ...over })
const sell = (payment: object) =>
  request(app)
    .post('/tickets')
    .set(as(seller))
    .send({ clientId: randomUUID(), items: [{ productId: 3, quantity: 1 }], payments: [payment] }) // 125 HTG

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
})

afterAll(() => pool.end())

it('is closed to sellers', async () => {
  expect((await request(app).get('/store/payment-methods').set(as(seller))).status).toBe(403)
  expect((await create({ name: 'Chèque', kind: 'other' }, seller)).status).toBe(403)
  expect((await update(CARD, {}, seller)).status).toBe(403)
})

it('adds a method the till can use at once, but no second cash nor a mobile one without provider', async () => {
  const { status, body } = await create({ name: ' Chèque ', kind: 'other' })
  expect(status).toBe(201)
  expect(await atTill()).toContain('Chèque')
  expect((await sell({ methodId: body.id, amountCents: 12_500 })).status).toBe(201)
  for (const kind of ['cash', 'mobile']) expect((await create({ name: 'Autre', kind })).status).toBe(400)
  expect((await create({ name: 'CHÈQUE', kind: 'card' })).body.error.code).toBe('method_exists')
  expect((await update(CARD, { name: 'chèque' })).body.error.code).toBe('method_exists')
})

it('renames without rewriting old tickets', async () => {
  const sale = (await sell({ methodId: CARD, amountCents: 12_500 })).body
  expect((await update(CARD, { name: 'Carte bancaire' })).status).toBe(200)
  const ticket = (await request(app).get(`/tickets/${sale.id}`).set(as(owner))).body
  expect(ticket.payments[0].name).toBe('Carte')
})

it('a method switched off leaves the till and stays in the back-office', async () => {
  expect((await update(CARD, { name: 'Carte', active: false })).body.active).toBe(false)
  expect(await atTill()).not.toContain('Carte')
  expect((await sell({ methodId: CARD, amountCents: 12_500 })).status).toBe(404)
  expect((await list()).find((m: { id: number }) => m.id === CARD)).toMatchObject({ name: 'Carte', active: false })
  expect((await update(CASH, { active: false })).body.error.code).toBe('cash_required')
})

it('still takes a mobile payment the customer made before it was switched off', async () => {
  const ask = () => request(app).post('/payment-intents').set(as(seller)).send({ methodId: MOBILE, amountCents: 12_500 })
  const intent = (await ask()).body
  await pool.query(`UPDATE payment_intents SET status = 'accepted' WHERE id = $1`, [intent.id])
  await update(MOBILE, { name: 'MonCash', active: false })
  expect((await ask()).status).toBe(404)
  expect((await sell({ methodId: MOBILE, intentId: intent.id })).status).toBe(201)
})

it('applies the new cash rounding to the next sale', async () => {
  expect((await update(CASH, { name: 'Espèces', roundingStepCents: 1000, roundingRule: 'down' })).status).toBe(200)
  expect((await sell({ methodId: CASH, tenderedCents: 12_000 })).body).toMatchObject({ totalCents: 12_500, roundingCents: -500, changeCents: 0 })
  expect((await update(CASH, { roundingStepCents: 700 })).status).toBe(400)
  expect((await update(CARD, { roundingStepCents: 500 })).body.error.code).toBe('rounding_cash_only')
})

it('never reaches another store', async () => {
  const { rows } = await pool.query<{ id: number }>(
    `WITH s AS (INSERT INTO stores (name) VALUES ('Autre') RETURNING id)
     INSERT INTO payment_methods (store_id, name, kind) SELECT id, 'Carte', 'card' FROM s RETURNING id`,
  )
  expect((await update(rows[0]!.id, {})).status).toBe(404)
  expect(await list()).toHaveLength(3)
})
