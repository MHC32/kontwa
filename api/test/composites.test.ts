import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { putItem, strangerShop } from './helpers.js'

const RICE = 1
const OIL = 2
const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
let loose = 0 // "Riz en vrac", by the kilo
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put', path: string, body?: object, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)
const stockOf = async (id: number) =>
  (await pool.query('SELECT stock::float AS stock FROM store_products WHERE product_id = $1', [id])).rows[0].stock as number
const stocks = async () => [await stockOf(RICE), await stockOf(OIL), await stockOf(loose)] as const

const BASKET = {
  name: 'Panier cadeau',
  categoryId: null,
  priceCents: 200_000,
  costCents: null,
  soldBy: 'unit',
  sku: null,
  barcode: null,
  trackStock: false,
  lowStockAt: null,
}
const parts = (...list: Array<[number, number]>) => list.map(([productId, quantity]) => ({ productId, quantity }))
const usual = () => parts([RICE, 1], [OIL, 2], [loose, 0.25])
const create = (components = usual(), over: object = {}) => call('post', '/store/products', { ...BASKET, stock: 0, components, ...over })
const sell = (items: object[], clientId: string = randomUUID()) =>
  call('post', '/tickets', { clientId, items, payments: [{ methodId: cashId, tenderedCents: 100_000_000 }] }, seller)

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  cashId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
  loose = (await pool.query(`SELECT id FROM products WHERE sold_by = 'weight'`)).rows[0].id
})
afterAll(() => pool.end())

it('takes its components off the shelf, and costs what they cost', async () => {
  const { id } = (await create()).body
  const [rice, oil, weighed] = await stocks()
  const sale = await sell([{ productId: id, quantity: 2 }])
  expect(sale.status).toBe(201)
  expect(sale.body.items).toMatchObject([{ name: 'Panier cadeau', quantity: 2, lineTotalCents: 400_000 }])
  expect(await stocks()).toEqual([rice - 2, oil - 4, weighed - 0.5])
  const item = (await call('get', `/store/products/${id}`)).body
  const cost = (await pool.query('SELECT id, cost_cents FROM products WHERE id = ANY($1::int[]) ORDER BY id', [[RICE, OIL, loose]])).rows
  const expected = cost[0].cost_cents + 2 * cost[1].cost_cents + cost[2].cost_cents / 4
  expect(item).toMatchObject({ composite: true, costCents: expected, trackStock: false })
  expect(item.components).toHaveLength(3)
  expect((await pool.query('SELECT cost_cents FROM ticket_items WHERE ticket_id = $1', [sale.body.id])).rows[0].cost_cents).toBe(expected)
  // The sum of the movements is still the stock.
  const { rows } = await pool.query(
    `SELECT 1 FROM store_products sp WHERE sp.stock <>
       (SELECT coalesce(sum(quantity), 0) FROM stock_movements m WHERE m.store_id = sp.store_id AND m.product_id = sp.product_id)`,
  )
  expect(rows).toEqual([])
})

it('gives back what left that day, even when the recipe has changed since', async () => {
  const { id } = (await create()).body
  const before = await stocks()
  const sale = (await sell([{ productId: id, quantity: 3 }])).body
  expect((await call('put', `/store/products/${id}`, { ...BASKET, components: parts([OIL, 10]) })).status).toBe(200)
  const back = (quantity: number) => call('post', `/tickets/${sale.id}/refund`, { clientId: randomUUID(), items: [{ productId: id, quantity }] })
  expect((await back(1)).status).toBe(201)
  expect(await stocks()).toEqual([before[0] - 2, before[1] - 4, before[2] - 0.5])
  expect((await back(2)).status).toBe(201)
  expect(await stocks()).toEqual(before)

  const second = (await sell([{ productId: id, quantity: 1 }])).body
  expect(await stockOf(OIL)).toBe(before[1] - 10) // the new recipe
  await call('put', `/store/products/${id}`, { ...BASKET, components: [] })
  expect((await call('post', `/tickets/${second.id}/cancel`, { reason: 'Erreur' })).status).toBe(200)
  expect(await stocks()).toEqual(before)
})

it('warns about the component that runs out, counting everything in the basket', async () => {
  const { id } = (await create(parts([RICE, 2]))).body
  await pool.query('UPDATE store_products SET stock = 5 WHERE product_id = $1', [RICE])
  const fine = await sell([{ productId: id, quantity: 1 }])
  expect(fine.body.warnings).toBeUndefined()
  // 3 left: one basket takes 2, and 2 more are sold alone.
  const short = await sell([
    { productId: id, quantity: 1 },
    { productId: RICE, quantity: 2 },
  ])
  expect(short.status).toBe(201)
  expect(short.body.warnings).toMatchObject([{ productId: RICE, available: 3 }])
  expect(await stockOf(RICE)).toBe(-1)
})

it('refuses recipes that make no sense, and creates nothing', async () => {
  const { id } = (await create()).body
  const stranger = await putItem(await strangerShop(), 'Ailleurs', 1000, 5)
  const family = (await call('post', `/store/products/3/family`, { options: ['Taille'], optionValues: ['S'] })).body.id
  expect(family).toBeGreaterThan(0)
  const before = (await pool.query('SELECT count(*)::int AS n FROM products')).rows[0].n
  const codes = [
    await create(parts([id, 1])),
    await create(parts([stranger, 1])),
    await create(parts([RICE, 1], [RICE, 2])),
    await create(parts([RICE, 0])),
    await create(usual(), { soldBy: 'weight' }),
    await call('put', `/store/products/${RICE}`, { ...BASKET, components: parts([OIL, 1]) }), // rice is already in the basket
    await call('put', `/store/products/${id}`, { ...BASKET, components: parts([id, 1]) }),
    await call('put', '/store/products/3', { ...BASKET, components: parts([4, 1]) }),
    await call('post', `/store/products/${id}/family`, { options: ['Taille'], optionValues: ['S'] }),
  ].map((r) => r.body.error?.code)
  expect(codes).toEqual([
    'nested_composite',
    'component_not_found',
    'invalid_input',
    'invalid_input',
    'invalid_input',
    'nested_composite',
    'component_not_found',
    'variant_not_composite',
    'variant_not_composite',
  ])
  expect((await pool.query('SELECT count(*)::int AS n FROM products')).rows[0].n).toBe(before)
})

it('has no stock to deliver or to count', async () => {
  const { id } = (await create()).body
  const adjust = await call('post', `/store/products/${id}/stock`, { reason: 'receipt', quantity: 3 })
  expect(adjust.body.error.code).toBe('stock_not_tracked')
})

it('survives two opposite sales and two recipes written at the same moment', async () => {
  const { id } = (await create()).body
  const before = await stocks()
  const sales = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      sell(
        i % 2
          ? [{ productId: id, quantity: 1 }]
          : [
              { productId: OIL, quantity: 1 },
              { productId: RICE, quantity: 1 },
            ],
      ),
    ),
  )
  expect(sales.map((r) => r.status)).toEqual(Array(6).fill(201))
  expect(await stocks()).toEqual([before[0] - 6, before[1] - 9, before[2] - 0.75])
  // 4 made of 5, and 5 made of 4: one of the two must lose.
  const both = await Promise.all([
    call('put', '/store/products/4', { ...BASKET, name: 'A', components: parts([5, 1]) }),
    call('put', '/store/products/5', { ...BASKET, name: 'B', components: parts([4, 1]) }),
  ])
  expect(both.map((r) => r.status).sort()).toEqual([200, 422])
})

const make = (productId: number, quantity: number, over: object = {}) =>
  call('post', '/stock/productions', { clientId: randomUUID(), productId, quantity, ...over })

it('made ahead, takes its components when it is made and only itself when it is sold', async () => {
  const { id } = (await create(usual(), { trackStock: true })).body
  const cost = (await call('get', `/store/products/${id}`)).body.costCents as number
  expect(cost).toBeGreaterThan(0) // known before the first batch
  const [rice, oil, weighed] = await stocks()
  const clientId = randomUUID()
  const twice = await Promise.all([make(id, 4, { clientId }), make(id, 4, { clientId })]) // a double tap
  expect(twice.map((r) => [r.status, r.body.stock])).toEqual([
    [200, 4],
    [200, 4],
  ])
  const after = [rice - 4, oil - 8, weighed - 1]
  expect(await stocks()).toEqual(after)
  expect((await sell([{ productId: id, quantity: 1 }])).status).toBe(201)
  expect([await stockOf(id), ...(await stocks())]).toEqual([3, ...after])
  // Rice costs more for the second batch: what is left averages the two.
  await pool.query('UPDATE products SET cost_cents = cost_cents + 3000 WHERE id = $1', [RICE])
  await make(id, 3)
  expect((await call('get', `/store/products/${id}`)).body.costCents).toBe(cost + 1500)
  // Saving the form again does not erase that cost.
  await call('put', `/store/products/${id}`, { ...BASKET, trackStock: true, components: usual() })
  expect((await call('get', `/store/products/${id}`)).body.costCents).toBe(cost + 1500)
  expect((await make(id, 7, { undo: true })).body.error.code).toBe('stock_insufficient')
  expect((await make(id, 6, { undo: true })).body.stock).toBe(0)
  expect(await stocks()).toEqual([rice - 1, oil - 2, weighed - 0.25])
  expect((await make(RICE, 1)).body.error.code).toBe('not_made_ahead')
})
