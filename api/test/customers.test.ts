import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
const WATER = 7 // 75 HTG
let owner = ''
let seller = ''
let cash = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put', path: string, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const add = async (fullName = 'Nadia Essai', phone = '') => (await call('post', '/customers', seller).send({ fullName, phone })).body.id as number
const sell = async (customerId: number | undefined, productId = RICE, quantity = 1, clientId = randomUUID()) =>
  call('post', '/tickets', seller).send({
    clientId,
    ...(customerId && { customerId }),
    items: [{ productId, quantity }],
    payments: [{ methodId: cash, tenderedCents: 1_000_000 }],
  })
const giveCard = (body: object) => call('post', '/store-cards').send({ pin: '4321', ...body })
const rule = (body: object) => call('put', '/settings/card-rule').send(body)
const read = async (id: number) => (await call('get', `/customers/${id}`)).body

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  cash = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
})
afterAll(() => pool.end())

describe('the address book', () => {
  it('knows a phone once, however it is written', async () => {
    const id = await add('Nadia Essai', '3700 1234')
    expect((await read(id)).phone).toBe('+50937001234')
    expect((await call('post', '/customers', seller).send({ fullName: 'Autre', phone: '+509 37-00-1234' })).body.error.code).toBe('customer_exists')
    expect((await call('post', '/customers', seller).send({ fullName: 'Autre', phone: '12' })).status).toBe(400)
    expect(await add('Sans téléphone')).toBeGreaterThan(id)
    expect(await add('Sans téléphone non plus')).toBeGreaterThan(id)
  })

  it('finds a customer by name, phone or number, and never hands a seller the whole list', async () => {
    const id = await add('Nadia Essai', '37001234')
    await add('Paul Essai')
    const find = async (q: string) => (await call('get', '/customers/search', seller).query({ q })).body.customers?.map((c: { id: number }) => c.id)
    expect([await find('nadia'), await find('0012'), await find('100%')]).toEqual([[id], [id], []])
    expect((await call('get', '/customers/search', seller)).status).toBe(400)
    expect((await call('get', '/customers', seller)).status).toBe(403)
    expect((await call('get', `/customers/${id}`, seller)).status).toBe(403)
    expect((await call('get', '/customers').query({ search: 'essai' })).body).toMatchObject({
      total: 2,
      counts: { all: 2, with: 0, without: 2, waiting: 0 },
    })
  })

  it('gives each customer a number of their own, even when two arrive at once', async () => {
    await Promise.all(['A', 'B', 'C', 'D'].map((name) => add(name)))
    const { rows } = await pool.query('SELECT number FROM customers ORDER BY number')
    expect(rows.map((r) => r.number)).toEqual([1, 2, 3, 4])
  })

  it('stays inside one business', async () => {
    const other = await strangerShop()
    const { rows } = await pool.query(`INSERT INTO customers (business_id, number, full_name) VALUES ($1, 1, 'Étranger') RETURNING id`, [
      other.businessId,
    ])
    expect((await call('get', `/customers/${rows[0].id}`)).status).toBe(404)
    expect((await call('put', `/customers/${rows[0].id}`).send({ fullName: 'X' })).status).toBe(404)
    expect((await sell(rows[0].id)).body.error.code).toBe('customer_not_found')
    expect((await giveCard({ customerId: rows[0].id })).status).toBe(404)
  })
})

describe('purchases', () => {
  it('belong to the customer named at the till, or to the owner of the card that pays', async () => {
    const id = await add()
    const clientId = randomUUID()
    const sale = await sell(id, RICE, 2, clientId)
    expect(sale.body.customer).toMatchObject({ id, name: 'Nadia Essai' })
    expect((await sell(id, RICE, 2, clientId)).status).toBe(200)
    expect((await sell(await add('Autre'), RICE, 2, clientId)).body.error.code).toBe('client_id_reused')
    const card = (await giveCard({ customerId: id })).body
    await call('post', `/store-cards/${card.id}/top-ups`).send({ clientId: randomUUID(), amountCents: 100_000, methodId: cash })
    const method = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'store_card'`)).rows[0].id
    const paid = await call('post', '/tickets', seller).send({
      clientId: randomUUID(),
      items: [{ productId: WATER, quantity: 1 }],
      payments: [{ methodId: method, amountCents: 7_500, cardToken: card.token }],
    })
    expect(paid.body.customer.id).toBe(id)
    await call('post', `/tickets/${sale.body.id}/refund`).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
    expect(await read(id)).toMatchObject({ saleCount: 2, spentCents: 82_500, card: { id: card.id }, tickets: [{ kind: 'refund' }, {}, {}] })
  })
})

describe('who gets a card', () => {
  it('everyone by default, one each', async () => {
    const id = await add()
    expect((await giveCard({ customerId: id })).body).toMatchObject({ customerId: id, holderName: 'Nadia Essai', customerNumber: 1 })
    expect((await giveCard({ customerId: id })).body.error.code).toBe('customer_has_card')
    expect((await giveCard({})).status).toBe(400)
    expect((await giveCard({ customerId: id, holderName: 'X' })).status).toBe(400)
  })

  it('after enough purchases: small, cancelled and refunded ones do not count', async () => {
    expect((await rule({ rule: 'purchases', purchases: 2, minCents: 50_000 })).status).toBe(200)
    const id = await add()
    await sell(id, WATER) // too small
    const cancelled = (await sell(id)).body.id
    await call('post', `/tickets/${cancelled}/cancel`).send({ reason: 'Erreur' })
    const refunded = (await sell(id)).body.id
    await call('post', `/tickets/${refunded}/refund`).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
    expect((await sell(id)).body).not.toHaveProperty('cardEarned')
    expect((await read(id)).progress).toMatchObject({ earned: false, done: 1, target: 2 })
    expect((await giveCard({ customerId: id })).body.error.code).toBe('card_not_earned')

    const last = await sell(id)
    expect(last.body.cardEarned).toBe(true)
    expect((await call('get', '/customers').query({ card: 'waiting' })).body).toMatchObject({ total: 1, customers: [{ id }] })
    expect((await sell(id)).body).not.toHaveProperty('cardEarned') // announced once
    // Earned is earned: a refund or a harder rule does not take it back.
    await call('post', `/tickets/${last.body.id}/refund`).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
    await rule({ rule: 'purchases', purchases: 50 })
    expect((await giveCard({ customerId: id })).status).toBe(201)
  })

  it('after an amount spent, whatever the size of the purchases', async () => {
    await rule({ rule: 'amount', amountCents: 150_000 })
    const id = await add()
    await sell(id)
    expect((await read(id)).progress).toEqual({ rule: 'amount', earned: false, done: 75_000, target: 150_000, productName: null })
    expect((await sell(id)).body.cardEarned).toBe(true)
  })

  it('at once, when a new rule finds customers who already bought enough', async () => {
    const id = await add()
    await sell(id)
    await add('Sans achat')
    await rule({ rule: 'amount', amountCents: 50_000 })
    expect((await call('get', '/customers').query({ card: 'waiting' })).body).toMatchObject({ total: 1, customers: [{ id, cardEarned: true }] })
  })

  it('by buying it, as an item like any other', async () => {
    await rule({ rule: 'sold', productId: WATER })
    const id = await add()
    await sell(id)
    expect((await giveCard({ customerId: id })).body.error.code).toBe('card_not_earned')
    const bought = (await sell(id, WATER)).body.id
    expect((await read(id)).progress).toMatchObject({ earned: true, productName: 'Eau 1,5 L' })
    await call('post', `/tickets/${bought}/refund`).send({ clientId: randomUUID(), items: [{ productId: WATER, quantity: 1 }] })
    expect((await giveCard({ customerId: id })).status).toBe(409) // the card was given back, and so was its price
  })

  it('or as a gift, with a reason that stays on the card', async () => {
    await rule({ rule: 'amount', amountCents: 500_000 })
    expect((await giveCard({ holderName: 'Voisin' })).status).toBe(409)
    expect((await pool.query('SELECT 1 FROM customers')).rowCount).toBe(0) // refused as a whole
    const card = (await giveCard({ holderName: 'Voisin', phone: '37009999', offeredReason: 'Ouverture du magasin' })).body
    const { events } = (await call('get', `/store-cards/${card.id}`)).body
    expect(events).toMatchObject([{ kind: 'created', reason: 'Offerte : Ouverture du magasin' }])
  })

  it('by a rule only the owner changes', async () => {
    expect((await call('put', '/settings/card-rule', seller).send({ rule: 'free' })).status).toBe(403)
    await pool.query(`UPDATE employees SET role = 'manager' WHERE email = $1`, [DEMO_EMAIL])
    expect((await call('put', '/settings/card-rule', seller).send({ rule: 'free' })).status).toBe(403)
    expect((await rule({ rule: 'sold', productId: 999 })).status).toBe(404)
    expect((await rule({ rule: 'purchases' })).status).toBe(400)
  })
})
