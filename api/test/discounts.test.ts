import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { discountCents, refundLineCents, spreadDiscount } from '../src/money.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
const OIL = 2 // 450 HTG
const BULK = 13 // 120 HTG a kilo
let owner = ''
let seller = ''
let cash = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const create = async (body: object) => (await call('post', '/discounts').send({ name: 'Bon client', kind: 'percent', value: 1000, ...body })).body.id
const sale = (discountId: number | undefined, items: object[], clientId: string = randomUUID()) => ({
  clientId,
  items,
  ...(discountId && { discountIds: [discountId] }),
  payments: [{ methodId: cash, tenderedCents: 1_000_000 }],
})
const refund = (id: number, productId: number, quantity: number) =>
  call('post', `/tickets/${id}/refund`).send({ clientId: randomUUID(), items: [{ productId, quantity }] })

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  cash = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
})
afterAll(() => pool.end())

it('shares a discount to the cent, never more than a line', () => {
  expect(discountCents(33_333, { kind: 'percent', value: 1250 })).toBe(4_167) // 4 166,625
  expect(spreadDiscount([100, 100, 100], 100)).toEqual([33, 33, 34])
  for (const lines of [
    [1, 1, 99_999],
    [7, 0, 13, 5_000],
    [2_000_000_000, 1, 3],
  ]) {
    const total = lines.reduce((a, b) => a + b, 0)
    for (const discount of [1, Math.floor(total / 3), total - 1]) {
      const shares = spreadDiscount(lines, discount)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(discount)
      expect(shares.every((share, i) => share >= 0 && share <= lines[i]!)).toBe(true)
    }
  }
  // Three refunds of one third give back exactly what was paid.
  let refundedCents = 0
  for (const refundedQuantity of [0, 1, 2]) refundedCents += refundLineCents({ paidCents: 100, quantity: 3, refundedQuantity, refundedCents }, 1)
  expect(refundedCents).toBe(100)
})

it('writes the discount on the sale and on each line', async () => {
  const id = await create({})
  const body = sale(id, [
    { productId: RICE, quantity: 2 },
    { productId: OIL, quantity: 1 },
  ])
  const made = await call('post', '/tickets', seller).send(body)
  expect(made.status).toBe(201)
  expect(made.body).toMatchObject({
    totalCents: 175_500,
    discounts: [{ id, name: 'Bon client', cents: 19_500 }],
    items: [
      { productId: RICE, unitPriceCents: 75_000, discountCents: 15_000, lineTotalCents: 135_000 },
      { productId: OIL, discountCents: 4_500, lineTotalCents: 40_500 },
    ],
  })
  expect((await call('post', '/tickets', seller).send(body)).status).toBe(200)
  const { discountIds: _, ...without } = body
  expect((await call('post', '/tickets', seller).send(without)).body.error.code).toBe('client_id_reused')
  // Renamed or removed later, the old ticket keeps its own copy.
  await call('delete', `/discounts/${id}`)
  expect((await call('get', `/tickets/${made.body.id}`)).body.discounts).toEqual([{ id, name: 'Bon client', cents: 19_500 }])
  expect((await call('post', '/tickets', seller).send({ ...body, clientId: randomUUID() })).body.error.code).toBe('discount_not_found')
})

it('gives back what was paid, not the full price, however it is split', async () => {
  const id = await create({ kind: 'amount', value: 10_001 })
  const { body } = await call('post', '/tickets', seller).send(
    sale(id, [
      { productId: RICE, quantity: 3 },
      { productId: BULK, quantity: 1.333 },
    ]),
  )
  const back: number[] = []
  for (const [product, quantity] of [
    [RICE, 1],
    [BULK, 0.5],
    [RICE, 1],
    [BULK, 0.833],
    [RICE, 1],
  ] as const) {
    const res = await refund(body.id, product, quantity)
    expect(res.status).toBe(201)
    back.push(res.body.totalCents)
  }
  expect(back.reduce((a, b) => a + b, 0)).toBe(body.totalCents)
  const day = (await pool.query(`SELECT to_char(now() AT TIME ZONE 'America/Port-au-Prince', 'YYYY-MM-DD') AS d`)).rows[0].d
  const report = (await call('get', '/reports/sales').query({ by: 'item', from: day, to: day })).body
  expect(report.total).toMatchObject({ netCents: 0, profitCents: 0 })
})

it('keeps the restricted ones for a manager, and refuses one larger than the sale', async () => {
  const boss = await create({ name: 'Geste', restricted: true })
  const items = [{ productId: OIL, quantity: 1 }]
  expect((await call('post', '/tickets', seller).send(sale(boss, items))).body.error.code).toBe('discount_restricted')
  expect((await call('post', '/tickets').send(sale(boss, items))).status).toBe(201)
  const big = await create({ name: 'Gros', kind: 'amount', value: 45_000 })
  expect((await call('post', '/tickets', seller).send(sale(big, items))).body.error.code).toBe('discount_too_big')
})

it('is managed by a manager, inside one business', async () => {
  const id = await create({})
  expect((await call('get', '/discounts', seller)).body.discounts).toEqual([
    { id, name: 'Bon client', kind: 'percent', value: 1000, restricted: false },
  ])
  expect((await call('post', '/discounts', seller).send({ name: 'Moi', kind: 'percent', value: 9000 })).status).toBe(403)
  expect((await call('post', '/discounts').send({ name: 'bon CLIENT', kind: 'amount', value: 1 })).status).toBe(409)
  expect((await call('post', '/discounts').send({ name: 'Gratuit', kind: 'percent', value: 10_000 })).status).toBe(400)
  expect((await call('put', `/discounts/${id}`).send({ name: 'Fidèle', kind: 'amount', value: 5_000 })).body.name).toBe('Fidèle')
  const other = await strangerShop()
  const { rows } = await pool.query(`INSERT INTO discounts (business_id, name, kind, value) VALUES ($1, 'X', 'amount', 1) RETURNING id`, [
    other.businessId,
  ])
  expect((await call('delete', `/discounts/${rows[0].id}`)).status).toBe(404)
  expect((await call('post', '/tickets').send(sale(rows[0].id, [{ productId: OIL, quantity: 1 }]))).body.error.code).toBe('discount_not_found')
})
