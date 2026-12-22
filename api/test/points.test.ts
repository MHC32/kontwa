import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { hashCardToken } from '../src/payments/store-card.js'
import { pointsFor, pointsKept } from '../src/points.js'
import { installTill, strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
let owner = ''
let seller = ''
let cash = 0
let byPoints = 0
let nadia = 0
let nadiaCard = '' // read at the till: she is at the counter

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put', path: string, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const read = async (id = nadia) => (await call('get', `/customers/${id}`)).body
const balance = async () => (await read()).points as number
const give = (points: number, reason = 'Anniversaire') => call('post', `/customers/${nadia}/points`).send({ points, reason })
/** Rice, 750 HTG each, part of it in points. */
const sell = (quantity: number, points = 0, body: object = { customerId: nadia, customerToken: nadiaCard }) =>
  call('post', '/tickets', seller).send({
    clientId: randomUUID(),
    ...body,
    items: [{ productId: RICE, quantity }],
    payments: [
      ...(points ? [{ methodId: byPoints, points }] : []),
      ...(points < quantity * 750 ? [{ methodId: cash, tenderedCents: 1_000_000 }] : []),
    ],
  })
const refund = (saleId: number, quantity: number) =>
  call('post', `/tickets/${saleId}/refund`).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity }] })

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  await call('put', '/settings/points').send({ rate: 200 }) // 2 %
  const { rows } = await pool.query<{ id: number; kind: string }>(
    'SELECT id, kind FROM payment_methods WHERE store_id = (SELECT min(id) FROM stores)',
  )
  cash = rows.find((m) => m.kind === 'cash')!.id
  byPoints = rows.find((m) => m.kind === 'points')!.id
  nadia = (await call('post', '/customers', seller).send({ fullName: 'Nadia Essai' })).body.id
  nadiaCard = (await call('post', '/store-cards').send({ customerId: nadia, pin: '4826', offeredReason: 'Essai' })).body.token
})
afterAll(() => pool.end())

it('rounds down to whole points', () => {
  expect([pointsFor(75_000, 200), pointsFor(4_999, 200), pointsFor(-5, 200), pointsFor(75_000, 0)]).toEqual([15, 0, 0, 0])
  expect([pointsKept(15, 50_000, 75_000), pointsKept(15, 0, 75_000), pointsKept(15, 10, 0)]).toEqual([10, 0, 0])
})

describe('earning and spending', () => {
  it('earns on what is paid, spends in part or in full, and says so on the receipt', async () => {
    const first = (await sell(2)).body
    expect(first.points).toEqual({ earned: 30, balance: 30 })
    await give(770)
    // 500 of 750 in points: the 250 left earn 5.
    const second = (await sell(1, 500)).body
    expect(second.points).toEqual({ earned: 5, balance: 305 })
    expect(second.payments.map((p: { kind: string; amountCents: number }) => [p.kind, p.amountCents])).toEqual([
      ['points', 50_000],
      ['cash', 25_000],
    ])
    expect((await call('get', `/tickets/${second.id}`)).body.points).toEqual({ earned: 5, balance: 305 })
    await give(445)
    expect((await sell(1, 750)).body.points).toEqual({ earned: 0, balance: 0 })
    expect((await read()).pointMovements.map((m: { kind: string; points: number }) => [m.kind, m.points])).toEqual([
      ['spent', -750],
      ['adjust', 445],
      ['earned', 5],
      ['spent', -500],
      ['adjust', 770],
      ['earned', 30],
    ])
  })

  it('never spends what is not there, nor without a customer, and two tills cannot spend it twice', async () => {
    await give(100)
    expect((await sell(1, 101)).body.error.code).toBe('points_insufficient')
    expect((await sell(1, 50, {})).body.error.code).toBe('customer_required')
    const both = await Promise.all([sell(1, 100), sell(1, 100)])
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(await balance()).toBe(13) // 650 HTG in cash, 2 %
    expect((await pool.query('SELECT count(*)::int AS n FROM tickets WHERE customer_id = $1', [nadia])).rows[0].n).toBe(1)
  })

  it('answers a resent sale with the same ticket, its points spent once', async () => {
    await give(100)
    const body = {
      clientId: randomUUID(),
      customerId: nadia,
      customerToken: nadiaCard,
      items: [{ productId: RICE, quantity: 1 }],
      payments: [
        { methodId: byPoints, points: 100 },
        { methodId: cash, tenderedCents: 65_000 },
      ],
    }
    expect((await call('post', '/tickets', seller).send(body)).status).toBe(201)
    expect((await call('post', '/tickets', seller).send(body)).status).toBe(200)
    expect(await balance()).toBe(13)
  })
})

describe('the customer at the counter', () => {
  const paul = async () => (await call('post', '/customers', seller).send({ fullName: 'Paul Essai' })).body.id as number

  it('spends points only with her card read, or a PIN of someone who may change points', async () => {
    await give(300)
    expect((await sell(1, 100, { customerId: nadia })).body.error.code).toBe('buyer_not_present')
    const other = await paul()
    const paulCard = (await call('post', '/store-cards').send({ customerId: other, pin: '4826', offeredReason: 'Essai' })).body.token
    expect((await sell(1, 100, { customerId: nadia, customerToken: paulCard })).body.error.code).toBe('buyer_not_present')
    const card = (await pool.query('SELECT id FROM store_cards WHERE customer_id = $1', [nadia])).rows[0].id
    expect((await call('post', `/store-cards/${card}/block`).send({ reason: 'Perdue' })).status).toBe(200)
    expect((await sell(1, 100)).body.error.code).toBe('buyer_not_present')

    const device = await installTill((await pool.query('SELECT min(id) AS id FROM stores')).rows[0].id)
    const till = (await request(app).post('/auth/pin').send({ device, pin: '2222' })).body.token
    const byPin = (approverPin: string) =>
      call('post', '/tickets', till).send({
        clientId: randomUUID(),
        customerId: nadia,
        approverPin,
        items: [{ productId: RICE, quantity: 1 }],
        payments: [
          { methodId: byPoints, points: 100 },
          { methodId: cash, tenderedCents: 65_000 },
        ],
      })
    expect((await byPin('2222')).body.error.code).toBe('approver_forbidden') // the seller herself
    const sale = await byPin('1111') // the owner
    expect(sale.status).toBe(201)
    expect((await pool.query('SELECT approved_by FROM tickets WHERE id = $1', [sale.body.id])).rows[0].approved_by).not.toBeNull()
    // The owner, signed in, may change points by hand: nothing more is asked.
    expect((await call('post', '/tickets').send({ ...saleOf(nadia), clientId: randomUUID() })).status).toBe(201)
  })

  it('takes a phone read a moment ago, for one sale only', async () => {
    await give(300)
    const shop = (await pool.query('SELECT min(id) AS id FROM stores')).rows[0].id
    const tap = async () => {
      const token = randomUUID().replaceAll('-', '').slice(0, 22)
      await pool.query(`INSERT INTO phone_taps (token_hash, customer_id, store_id, expires_at) VALUES ($1, $2, $3, now() + interval '2 minutes')`, [
        hashCardToken(token),
        nadia,
        shop,
      ])
      return token
    }
    const phone = await tap()
    expect((await sell(1, 100, { customerId: nadia, customerToken: phone })).status).toBe(201)
    expect((await sell(1, 100, { customerId: nadia, customerToken: phone })).body.error.code).toBe('buyer_not_present')
  })
})

const saleOf = (customerId: number) => ({
  customerId,
  items: [{ productId: RICE, quantity: 1 }],
  payments: [
    { methodId: byPoints, points: 100 },
    { methodId: cash, tenderedCents: 65_000 },
  ],
})

describe('giving back', () => {
  it('gives points back first, takes back what the goods had earned, and ends at zero', async () => {
    await give(1000)
    const sale = (await sell(2, 1000)).body // 500 in cash: 10 points
    expect(await balance()).toBe(10)
    const half = (await refund(sale.id, 1)).body
    expect(half.payments.map((p: { kind: string; amountCents: number }) => [p.kind, p.amountCents])).toEqual([['points', 75_000]])
    expect(await balance()).toBe(760)
    const rest = (await refund(sale.id, 1)).body
    expect(rest.payments.map((p: { kind: string; amountCents: number }) => [p.kind, p.amountCents])).toEqual([
      ['points', 25_000],
      ['cash', 50_000],
    ])
    expect(rest.points).toEqual({ earned: -10, balance: 1000 })
  })

  it('puts everything back when the sale is cancelled, even below zero', async () => {
    const sale = (await sell(2)).body
    await sell(1, 30)
    expect(await balance()).toBe(14)
    await call('post', `/tickets/${sale.id}/cancel`).send({ reason: 'Erreur' })
    expect(await balance()).toBe(-16)
    expect((await sell(1, 1)).body.error.code).toBe('points_insufficient')
  })
})

it('is set by the owner alone; at zero, nothing is earned and points are still spent', async () => {
  expect((await call('put', '/settings/points', seller).send({ rate: 100 })).status).toBe(403)
  expect((await call('put', '/settings/points').send({ rate: 2001 })).status).toBe(400)
  await give(100)
  await call('put', '/settings/points').send({ rate: 0 })
  expect((await sell(1, 100)).body.points).toEqual({ earned: 0, balance: 0 })
  expect((await give(-1)).body.error.code).toBe('points_insufficient')
  expect((await call('post', `/customers/${nadia}/points`, seller).send({ points: 5, reason: 'x' })).status).toBe(403)
})

describe('the address book as a file', () => {
  const send = (csv: string, dryRun = false) => call('post', '/customers/import').send({ csv, dryRun })

  it('takes an export back unchanged, and adds new people with their points', async () => {
    await call('put', `/customers/${nadia}`).send({
      fullName: 'Nadia Essai',
      phone: '37001234',
      email: 'NADIA@exemple.ht',
      address: 'Delmas 33; bis',
    })
    await give(40)
    const file = await call('get', '/customers/export')
    expect(file.text).toContain(`Nadia Essai;'+50937001234;nadia@exemple.ht;"Delmas 33; bis"`)
    expect((await send(file.text)).body).toMatchObject({ created: 0, errors: [], saved: true })
    expect(await read()).toMatchObject({ phone: '+50937001234', email: 'nadia@exemple.ht', address: 'Delmas 33; bis', points: 40 })

    const csv = 'nom,telephone,points\nPaul Essai,3700 9999,120\n'
    expect((await send(csv, true)).body).toEqual({ created: 1, updated: 0, errors: [], saved: false })
    expect((await call('get', '/customers/search').query({ q: 'Paul' })).body.customers).toEqual([])
    await send(csv)
    expect((await call('get', '/customers/search').query({ q: 'Paul' })).body.customers[0]).toMatchObject({ phone: '+50937009999', points: 120 })
  })

  it('saves nothing when one line is wrong, and names every wrong line', async () => {
    const stranger = await strangerShop()
    await pool.query(`INSERT INTO customers (business_id, number, full_name) VALUES ($1, 900, 'Ailleurs')`, [stranger.businessId])
    const { body } = await send('Numéro;Nom;Téléphone;E-mail\n;Bon Essai;;\n;;;\n900;Volé;;\n;Paul;12;\n;Paul;;pas-un-mail\n')
    expect(body).toMatchObject({ created: 1, saved: false })
    expect(body.errors.map((e: { line: number }) => e.line)).toEqual([3, 4, 5])
    expect((await call('get', '/customers/search').query({ q: 'Bon Essai' })).body.customers).toEqual([])
    expect((await call('get', '/customers/export', seller)).status).toBe(403)
    expect((await call('post', '/customers/import', seller).send({ csv: 'Nom\nx', dryRun: true })).status).toBe(403)
  })
})

it('reads the whole history, a page at a time, for this business only', async () => {
  for (let i = 0; i < 22; i++) await sell(1)
  const { tickets } = await read()
  expect(tickets).toHaveLength(20)
  const next = await call('get', `/customers/${nadia}/tickets`).query({ before: tickets.at(-1).id })
  expect(next.body.tickets).toHaveLength(2)
  expect((await call('get', `/customers/${nadia}/tickets`, seller).query({ before: 1 })).status).toBe(403)
})
