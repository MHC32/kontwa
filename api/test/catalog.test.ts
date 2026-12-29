import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { putItem, strangerShop } from './helpers.js'

const RICE = 1
const BULK_RICE = 13
const app = createApp()
let seller = ''
let owner = ''
let drinks = 0
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string

const ITEM = {
  name: 'Bière locale',
  categoryId: null as number | null,
  priceCents: 15_000 as number | null,
  costCents: 11_000 as number | null,
  soldBy: 'unit',
  sku: 'BIERE',
  barcode: null as string | null,
  trackStock: true,
  lowStockAt: 6 as number | null,
}
const create = (over: object = {}, token = owner) =>
  request(app)
    .post('/store/products')
    .set(as(token))
    .send({ ...ITEM, stock: 24, ...over })
const update = (id: number, over: object = {}) =>
  request(app)
    .put(`/store/products/${id}`)
    .set(as(owner))
    .send({ ...ITEM, ...over })
const get = (id: number) => request(app).get(`/store/products/${id}`).set(as(owner))
const list = async (query: object = {}) =>
  (await request(app).get('/store/products').query(query).set(as(owner))).body as {
    products: Array<{ id: number; name: string; categoryName: string | null; categoryCount: number; soldThisWeek: number }>
    total: number
    counts: { selling: number; low: number; archived: number }
  }
const names = async (query: object = {}) => (await list(query)).products.map((p) => p.name)
const adjust = (id: number, body: object) => request(app).post(`/store/products/${id}/stock`).set(as(owner)).send(body)
const archive = (id: number, archived: boolean) => request(app).put(`/store/products/${id}/archived`).set(as(owner)).send({ archived })
const sellRice = async (quantity = 1) => {
  const { rows } = await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'cash'`)
  return request(app)
    .post('/tickets')
    .set(as(seller))
    .send({ clientId: randomUUID(), items: [{ productId: RICE, quantity }], payments: [{ methodId: rows[0]!.id, tenderedCents: 10_000_000 }] })
}
/** An item and a category of another shop: never readable, never writable. */
const foreign = async () => {
  const shop = await strangerShop()
  const { rows } = await pool.query<{ id: number }>(`INSERT INTO categories (business_id, name) VALUES ($1, 'Autre') RETURNING id`, [shop.businessId])
  return { product: await putItem(shop, 'Autre', 100, 1), category: rows[0]!.id }
}

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  drinks = (await pool.query(`SELECT id FROM categories WHERE name = 'Boissons'`)).rows[0].id
})

afterAll(() => pool.end())

describe('who manages the catalog', () => {
  it('a seller reads and changes nothing here', async () => {
    const calls = [
      request(app).get('/store/products'),
      request(app).get(`/store/products/${RICE}`),
      request(app).post('/store/products').send(ITEM),
      request(app).put(`/store/products/${RICE}`).send(ITEM),
      request(app).post(`/store/products/${RICE}/stock`).send({ reason: 'receipt', quantity: 1 }),
      request(app).put(`/store/products/${RICE}/archived`).send({ archived: true }),
      request(app).post('/categories').send({ name: 'X', color: '#000000' }),
      request(app).put(`/categories/${drinks}`).send({ name: 'X', color: '#000000' }),
      request(app).delete(`/categories/${drinks}`),
    ]
    for (const call of calls) expect((await call.set(as(seller))).status).toBe(403)
  })

  it('nor does an owner reach another store', async () => {
    const other = await foreign()
    expect((await get(other.product)).status).toBe(404)
    expect((await update(other.product)).status).toBe(404)
    expect((await adjust(other.product, { reason: 'receipt', quantity: 5 })).status).toBe(404)
    expect((await archive(other.product, true)).status).toBe(404)
    expect((await request(app).delete(`/categories/${other.category}`).set(as(owner))).status).toBe(404)
    expect((await create({ categoryId: other.category })).body.error.code).toBe('category_not_found')
    expect(await names({ search: 'Autre' })).toEqual([])
  })
})

describe('items', () => {
  it('creates an item, with its cost, that the till can sell at once', async () => {
    const res = await create({ categoryId: drinks })
    expect(res.status).toBe(201)
    expect((await get(res.body.id)).body).toEqual({
      ...ITEM,
      id: res.body.id,
      categoryId: drinks,
      categoryName: 'Boissons',
      categoryColor: expect.stringMatching(/^#/),
      stock: 24,
      archived: false,
      low: false,
      idealStock: null,
      photoId: null,
      familyId: null, // a single version
      familyName: null,
      optionValues: null,
      composite: false, // not made of other items
      components: [],
      modifierIds: [],
      taxIds: [],
      description: null,
      color: null,
      favorite: false,
      sold: false,
      available: true,
      basePriceCents: ITEM.priceCents,
      stores: [{ storeId: 1, name: 'Boutik Solèy', stock: 24, lowStockAt: 6, idealStock: null, priceCents: null, available: true, favorite: false }],
    })
    const till = (await request(app).get('/products?search=BIERE').set(as(seller))).body.products
    expect(till).toMatchObject([{ id: res.body.id, priceCents: 15_000 }])
  })

  it('edits everything but the stock: a sale made meanwhile is never erased', async () => {
    const before = (await get(RICE)).body
    await sellRice(3)
    expect((await update(RICE, { name: 'Riz 5 lb Premium', stock: before.stock })).status).toBe(200)
    expect((await get(RICE)).body).toMatchObject({ name: 'Riz 5 lb Premium', stock: before.stock - 3, sold: true })
  })

  it('refuses a SKU or a barcode already used in the store, whatever the case of the SKU', async () => {
    expect((await create({ sku: 'RIZ-5LB' })).body.error.code).toBe('sku_taken')
    expect((await create({ sku: 'riz-5lb' })).body.error.code).toBe('sku_taken')
    expect((await create({ barcode: '2000000000015' })).body.error.code).toBe('barcode_taken')
    const free = (await create()).body.id
    expect((await update(free, { sku: 'Riz-5lb' })).status).toBe(409)
    expect((await update(free, { name: 'Bière' })).status).toBe(200) // keeping its own SKU is fine
  })

  it('treats an empty reference as no reference', async () => {
    expect((await create({ sku: ' ', barcode: '' })).status).toBe(201)
    expect((await create({ sku: '', barcode: ' ' })).status).toBe(201)
  })

  it('refuses half units, a price of zero or less, and a change of unit once sold', async () => {
    expect((await create({ stock: 1.5 })).status).toBe(400)
    expect((await create({ soldBy: 'weight', stock: 1.5 })).status).toBe(201)
    expect((await create({ sku: null, priceCents: -5 })).status).toBe(400)
    expect((await create({ sku: null, priceCents: 0 })).status).toBe(400)
    await sellRice()
    expect((await update(RICE, { soldBy: 'weight' })).body.error.code).toBe('sold_by_locked')
  })
})

describe('stock', () => {
  it('adds a delivery to the current stock, or sets what was counted', async () => {
    const { stock } = (await get(RICE)).body
    expect((await adjust(RICE, { reason: 'receipt', quantity: 12 })).body).toEqual({ stock: stock + 12 })
    expect((await adjust(RICE, { reason: 'loss', quantity: 2 })).body).toEqual({ stock: stock + 10 })
    expect((await adjust(RICE, { reason: 'count', quantity: 37 })).body).toEqual({ stock: 37 })
  })

  it('counts two deliveries recorded at the same moment', async () => {
    const { stock } = (await get(RICE)).body
    await Promise.all([adjust(RICE, { reason: 'receipt', quantity: 5 }), adjust(RICE, { reason: 'receipt', quantity: 7 })])
    expect((await get(RICE)).body.stock).toBe(stock + 12)
  })

  it('refuses half units, both at once, and an item without stock tracking', async () => {
    expect((await adjust(RICE, { reason: 'receipt', quantity: 0.5 })).body.error.code).toBe('quantity_not_whole')
    expect((await adjust(BULK_RICE, { reason: 'count', quantity: 50.5 })).body).toEqual({ stock: 50.5 })
    expect((await adjust(RICE, { reason: 'receipt', quantity: 0 })).status).toBe(400)
    expect((await adjust(14, { reason: 'receipt', quantity: 1 })).body.error.code).toBe('stock_not_tracked')
  })
})

describe('items list', () => {
  it('filters by status, category and text', async () => {
    await adjust(RICE, { reason: 'count', quantity: 0 })
    expect(await names({ status: 'low' })).toContain('Riz 5 lb')
    expect(await names({ status: 'low' })).not.toContain('Riz en vrac')
    const inDrinks = (await list({ categoryId: drinks })).products as Array<{ categoryId?: number }>
    expect(inDrinks.length).toBeGreaterThan(0)
    expect(inDrinks.every((p) => p.categoryId === drinks)).toBe(true)
    expect(await names({ search: 'riz-5lb' })).toEqual(['Riz 5 lb'])
  })

  it('archives out of the till and the list, and back', async () => {
    expect((await archive(RICE, true)).status).toBe(204)
    expect(await names({ search: 'Riz 5' })).toEqual([])
    expect(await names({ status: 'archived' })).toEqual(['Riz 5 lb'])
    expect((await sellRice()).status).not.toBe(201)
    await archive(RICE, false)
    expect((await sellRice()).status).toBe(201)
  })

  it('pages shelf by shelf without repeating or skipping, and counts the whole shelf', async () => {
    const all = await list({ limit: 100 })
    const shelves = all.products.map((p) => p.categoryName)
    expect(shelves).toEqual([...shelves].sort((a, b) => shelves.indexOf(a) - shelves.indexOf(b))) // each category in one block
    const first = await list({ limit: 4 })
    expect(first).toMatchObject({ total: all.products.length, products: [{ categoryName: 'Épicerie', categoryCount: 9 }, {}, {}, {}] })
    const seen: string[] = []
    for (let page = 1; seen.length < first.total; page++) seen.push(...(await names({ limit: 4, page })))
    expect(seen).toEqual(all.products.map((p) => p.name))
    expect(await list({ page: 99 })).toMatchObject({ products: [], total: all.products.length })
  })

  it('finds a category by name, and counts every status whatever the search', async () => {
    await archive(RICE, true)
    const found = await list({ search: 'boiss' })
    expect(found.products.map((p) => p.name)).toEqual(['Eau 1,5 L', 'Jus de fruit 1 L'])
    expect(found.counts).toEqual({ selling: 13, low: 2, archived: 1 })
  })

  it('says how many were sold this week, what came back taken off', async () => {
    const { body } = await sellRice(5)
    await request(app)
      .post(`/tickets/${body.id}/refund`)
      .set(as(owner))
      .send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 2 }] })
    expect((await list({ search: 'RIZ-5LB' })).products[0]!.soldThisWeek).toBe(3)
  })
})

describe('categories', () => {
  const post = (body: object) => request(app).post('/categories').set(as(owner)).send(body)

  it('creates and renames, one name per store', async () => {
    const res = await post({ name: 'Bébé', color: '#DB2777' })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ name: 'Bébé', color: '#db2777' })
    expect((await post({ name: 'bébé', color: '#000000' })).body.error.code).toBe('category_exists')
    const put = await request(app).put(`/categories/${res.body.id}`).set(as(owner)).send({ name: 'bébé', color: '#000000' })
    expect(put.body).toMatchObject({ name: 'bébé', color: '#000000' })
  })

  it('deleting one keeps its items, without a category', async () => {
    const item = (await list({ categoryId: drinks })).products[0]!
    expect((await request(app).delete(`/categories/${drinks}`).set(as(owner))).status).toBe(204)
    expect((await get(item.id)).body).toMatchObject({ categoryId: null, categoryName: null })
  })
})
