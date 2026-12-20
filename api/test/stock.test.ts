import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // sold by the unit, 40 on the shelf, cost 600
const OIL = 2
let owner = ''
let seller = ''
let second = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const headers = (token: string, store: number) => ({ Authorization: `Bearer ${token}`, 'X-Store-Id': String(store) })
const get = async (path: string, store = 1) => (await request(app).get(path).set(headers(owner, store))).body
const send = (method: 'post' | 'put', path: string, body: object = {}, store = 1, token = owner) =>
  request(app)[method](path).set(headers(token, store)).send(body)
const stockOf = async (productId: number, store = 1) => (await get(`/store/products/${productId}`, store)).stock as number
const journal = async (productId: number, store = 1) =>
  (await get(`/stock/movements?productId=${productId}`, store)).movements.map((m: { reason: string; quantity: number; stockAfter: number }) => [
    m.reason,
    m.quantity,
    m.stockAfter,
  ])
const sell = async (productId: number, quantity: number) => {
  const cash = (await get('/payment-methods')).paymentMethods.find((m: { kind: string }) => m.kind === 'cash').id
  const res = await send('post', '/tickets', {
    clientId: randomUUID(),
    items: [{ productId, quantity }],
    payments: [{ methodId: cash, tenderedCents: 90_000_000 }],
  })
  expect(res.status).toBe(201)
  return res.body.id as number
}

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  second = (await send('post', '/stores', { name: 'Solèy Jacmel', address: '' })).body.id
})

// The promise of the whole module, checked after every test: the movements always add up to the stock.
afterEach(async () => {
  const { rows } = await pool.query(
    `SELECT sp.store_id, sp.product_id, sp.stock, sum(m.quantity) AS explained, (array_agg(m.stock_after ORDER BY m.id DESC))[1] AS last
     FROM store_products sp LEFT JOIN stock_movements m USING (store_id, product_id) GROUP BY 1, 2, 3
     HAVING sp.stock <> coalesce(sum(m.quantity), 0) OR sp.stock <> coalesce((array_agg(m.stock_after ORDER BY m.id DESC))[1], 0)`,
  )
  expect(rows).toEqual([])
})
afterAll(() => pool.end())

describe('the journal', () => {
  it('tells a sale, its refund, a cancelled sale and what a person corrected', async () => {
    const sale = await sell(RICE, 3)
    await send('post', `/tickets/${sale}/refund`, { clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
    await send('post', `/tickets/${await sell(RICE, 2)}/cancel`, { reason: 'Erreur' })
    await send('post', `/store/products/${RICE}/stock`, { reason: 'breakage', quantity: 4, note: 'Sac percé' })
    expect(await journal(RICE)).toEqual([
      ['breakage', -4, 34],
      ['cancel', 2, 38],
      ['sale', -2, 36],
      ['refund', 1, 38],
      ['sale', -3, 37],
      ['initial', 40, 40],
    ])
    const [last] = (await get(`/stock/movements?productId=${RICE}&reason=loss`)).movements
    expect(last).toMatchObject({ note: 'Sac percé', employeeName: 'Patronne Démo', name: 'Riz 5 lb' })
  })

  it('cannot be rewritten, even by hand', async () => {
    await expect(pool.query('UPDATE stock_movements SET quantity = 1')).rejects.toThrow('append-only')
    await expect(pool.query('DELETE FROM stock_movements')).rejects.toThrow('append-only')
  })

  it('counts a form sent twice only once, even at the same moment', async () => {
    const delivery = { reason: 'receipt', quantity: 10, clientId: randomUUID() }
    const answers = await Promise.all([1, 2, 3].map(() => send('post', `/store/products/${RICE}/stock`, delivery)))
    expect(answers.map((res) => res.body.stock)).toEqual([50, 50, 50])
  })

  it('stays inside the shop and away from sellers', async () => {
    expect((await get('/stock/movements', second)).movements).toEqual([])
    for (const path of ['/stock/movements', '/stock/transfers', '/stock/counts', '/stock/value'])
      expect((await request(app).get(path).set(headers(seller, 1))).status).toBe(403)
  })

  it('says what the shelves are worth', async () => {
    const before = await get('/stock/value')
    await send('post', `/store/products/${RICE}/stock`, { reason: 'receipt', quantity: 2 })
    const after = await get('/stock/value')
    expect(after.costCents - before.costCents).toBe(120_000)
    expect(after.retailCents - before.retailCents).toBe(150_000)
    expect((await get('/stock/value', second)).costCents).toBe(0)
  })
})

describe('transfers', () => {
  const ship = (over: object = {}, store = 1) =>
    send('post', '/stock/transfers', { clientId: randomUUID(), toStoreId: second, items: [{ productId: RICE, quantity: 15 }], ...over }, store)

  it('leaves one shelf when sent and reaches the other when received, once', async () => {
    const { id } = (await ship()).body
    expect([await stockOf(RICE), await stockOf(RICE, second)]).toEqual([25, 0]) // in the van: in no shop
    expect((await get('/stock/value', second)).toReceiveCount).toBe(1)
    expect((await send('post', `/stock/transfers/${id}/receive`)).status).toBe(404) // not by the sender
    const twice = await Promise.all([1, 2].map(() => send('post', `/stock/transfers/${id}/receive`, {}, second)))
    expect(twice.map((res) => res.status).sort()).toEqual([204, 409])
    expect([await stockOf(RICE), await stockOf(RICE, second)]).toEqual([25, 15])
    expect((await send('post', `/stock/transfers/${id}/cancel`)).body.error.code).toBe('transfer_closed')
    const [arrived] = (await get('/stock/movements', second)).movements
    expect(arrived).toMatchObject({ reason: 'transfer_in', quantity: 15, otherStore: 'Boutik Solèy' })
  })

  it('comes back when cancelled on the way', async () => {
    const { id } = (await ship()).body
    expect((await send('post', `/stock/transfers/${id}/cancel`)).status).toBe(204)
    expect(await stockOf(RICE)).toBe(40)
    expect(await get(`/stock/transfers/${id}`, second)).toMatchObject({ status: 'cancelled', items: [{ name: 'Riz 5 lb', quantity: 15 }] })
  })

  it('sends a resent form once', async () => {
    const clientId = randomUUID()
    const [a, b] = await Promise.all([ship({ clientId }), ship({ clientId })])
    expect(a!.body.id).toBe(b!.body.id)
    expect(await stockOf(RICE)).toBe(25)
  })

  it('refuses more than the shelf holds, the same shop, and somebody else’s', async () => {
    expect((await ship({ items: [{ productId: RICE, quantity: 41 }] })).body.error.code).toBe('stock_insufficient')
    expect((await ship({ toStoreId: 1 })).body.error.code).toBe('destination_invalid')
    expect((await ship({ toStoreId: (await strangerShop()).storeId })).body.error.code).toBe('destination_invalid')
    expect(await stockOf(RICE)).toBe(40)
    expect((await get('/stock/transfers')).transfers).toEqual([])
  })

  it('does not block two shops that send to each other at the same time', async () => {
    await send('post', `/store/products/${RICE}/stock`, { reason: 'receipt', quantity: 20 }, second)
    await send('post', `/store/products/${OIL}/stock`, { reason: 'receipt', quantity: 20 }, second)
    const items = [
      { productId: OIL, quantity: 1 },
      { productId: RICE, quantity: 1 },
    ]
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, i) => (i % 2 ? ship({ items }) : ship({ items: [...items].reverse(), toStoreId: 1 }, second))),
    )
    expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201, 201, 201])
  })
})

describe('counting the shelves', () => {
  const start = async (categoryId: number | null = null) => (await send('post', '/stock/counts', { categoryId })).body.id as number
  const count = (id: number, productId: number, counted: number | null) => send('put', `/stock/counts/${id}/items/${productId}`, { counted })

  it('applies the gap, so what was sold after the line was counted stays sold', async () => {
    const id = await start()
    expect((await count(id, RICE, 38)).body).toEqual({ expected: 40, counted: 38 })
    await sell(RICE, 5)
    expect((await send('post', `/stock/counts/${id}/close`)).status).toBe(204)
    expect(await stockOf(RICE)).toBe(33) // 38 really there, then 5 sold
    expect((await journal(RICE))[0]).toEqual(['count', -2, 33])
  })

  it('leaves alone what was not counted, and what was right', async () => {
    const id = await start()
    const oil = await stockOf(OIL)
    await count(id, OIL, 0)
    await count(id, OIL, null) // a slip of the finger, taken back
    await count(id, RICE, 40)
    await send('post', `/stock/counts/${id}/close`)
    expect(await stockOf(OIL)).toBe(oil)
    expect((await journal(RICE)).length).toBe(1)
    const { progress } = await get(`/stock/counts/${id}`)
    expect(progress).toMatchObject({ counted: 1, gaps: 0, gapCents: 0 })
  })

  it('one at a time in a shop, and nothing moves once it is over', async () => {
    const id = await start()
    expect((await send('post', '/stock/counts', { categoryId: null })).body.error.code).toBe('count_open')
    await count(id, RICE, 10)
    await send('post', `/stock/counts/${id}/cancel`)
    expect(await stockOf(RICE)).toBe(40)
    expect((await count(id, RICE, 10)).body.error.code).toBe('count_closed')
    expect((await send('post', `/stock/counts/${id}/close`)).body.error.code).toBe('count_closed')
  })

  it('closed twice at the same moment, corrects once', async () => {
    const id = await start()
    await count(id, RICE, 30)
    const twice = await Promise.all([1, 2].map(() => send('post', `/stock/counts/${id}/close`)))
    expect(twice.map((res) => res.status).sort()).toEqual([204, 409])
    expect(await stockOf(RICE)).toBe(30)
  })

  it('can be about one category, tracked items only', async () => {
    const drinks = (await get('/categories')).categories.find((c: { name: string }) => c.name === 'Boissons').id
    const id = await start(drinks)
    const { label, items } = await get(`/stock/counts/${id}`)
    expect(label).toBe('Boissons')
    expect(items.every((i: { categoryName: string }) => i.categoryName === 'Boissons')).toBe(true)
    expect((await count(id, RICE, 1)).status).toBe(404)
    expect((await count(id, items[0].productId, 1.5)).body.error.code).toBe('quantity_not_whole')
    expect((await request(app).get(`/stock/counts/${id}`).set(headers(owner, second))).status).toBe(404)
  })
})

it('counts only what one supplier delivers, and gives the journal of a period as a file', async () => {
  const supplierId = (await send('post', '/suppliers', { name: 'Dépôt Lakay', phone: '' })).body.id
  expect((await send('post', '/stock/counts', { supplierId })).body.error.code).toBe('nothing_to_count')
  await send('post', '/purchase-orders', {
    clientId: randomUUID(),
    supplierId,
    items: [{ productId: OIL, packs: 1, packSize: 12, packCostCents: 1 }],
  })
  const { id } = (await send('post', '/stock/counts', { supplierId })).body
  expect(await get(`/stock/counts/${id}`)).toMatchObject({ label: 'Dépôt Lakay', items: [{ productId: OIL }] })

  await sell(RICE, 2)
  const file = (query: string) => request(app).get(`/stock/movements.csv?${query}`).set(headers(owner, 1))
  const { text } = await file('reason=sale')
  expect(text.trim().split('\r\n')).toHaveLength(2)
  expect(text).toMatch(/;Riz[^;]*;Vente;-2;38;/)
  expect((await file('from=2020-01-01&to=2020-01-31')).text.trim().split('\r\n')).toHaveLength(1)
  expect((await file('from=2020-01-01')).status).toBe(400)
})
