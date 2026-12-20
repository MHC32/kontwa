import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const RICE = 1
const app = createApp()
let seller = ''
let owner = ''
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put', path: string, body?: object, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)

const version = (optionValues: string[], over: object = {}) => ({
  optionValues,
  priceCents: 50_000,
  costCents: 30_000,
  sku: null,
  barcode: null,
  lowStockAt: null,
  stock: 4,
  ...over,
})
const SHIRT = { name: 'T-shirt', categoryId: null as number | null, soldBy: 'unit', trackStock: true, options: ['Taille', 'Couleur'] }
const VERSIONS = [version(['S', 'Rouge'], { barcode: '1111' }), version(['M', 'Rouge']), version(['L', 'Rouge'], { priceCents: 60_000 })]
const createShirt = (over: object = {}) => call('post', '/store/families', { ...SHIRT, variants: VERSIONS, ...over })
type Row = { id: number; name: string; stock: number; priceCents: number; optionValues: string[]; familyId: number; archived: boolean }
const till = async (query: string) => (await call('get', `/products?${query}`, undefined, seller)).body.products as Row[]
const family = async (id: number) => (await call('get', `/store/families/${id}`)).body as { name: string; sold: boolean; variants: Row[] }
const sell = async (productId: number, quantity = 1) => {
  const { rows } = await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'cash' ORDER BY id`)
  const payments = [{ methodId: rows[0]!.id, tenderedCents: 10_000_000 }]
  return call('post', '/tickets', { clientId: randomUUID(), items: [{ productId, quantity }], payments }, seller)
}

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
})
afterAll(() => pool.end())

it('creates every version, each with its price and its stock, in the order they were typed', async () => {
  const res = await createShirt()
  expect(res.status).toBe(201)
  const versions = await till('search=t-shirt')
  expect(versions.map((v) => [v.name, v.priceCents, v.stock])).toEqual([
    ['T-shirt (S, Rouge)', 50_000, 4],
    ['T-shirt (M, Rouge)', 50_000, 4],
    ['T-shirt (L, Rouge)', 60_000, 4],
  ])
  expect(versions[0]).toMatchObject({ familyId: res.body.id, familyName: 'T-shirt', optionValues: ['S', 'Rouge'] })
  expect(versions[0]).not.toHaveProperty('costCents') // a seller never sees the margin
  expect(await till(`familyId=${res.body.id}`)).toHaveLength(3)
  expect((await till('search=1111')).map((v) => v.name)).toEqual(['T-shirt (S, Rouge)']) // a scan gives the exact one
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM stores s WHERE NOT EXISTS (SELECT 1 FROM store_products WHERE store_id = s.id AND product_id = $1)',
    [versions[0]!.id],
  )
  expect(rows[0].n).toBe(0)
})

it('sells one version without touching the stock of the others', async () => {
  await createShirt()
  const [s, m] = await till('search=t-shirt')
  const sale = await sell(m!.id, 3)
  expect(sale.status).toBe(201)
  expect(sale.body.items[0].name).toBe('T-shirt (M, Rouge)')
  expect((await till('search=t-shirt')).map((v) => v.stock)).toEqual([4, 1, 4])
  expect(s!.stock).toBe(4)
})

it('refuses versions that repeat, miss a value, or take a barcode in use, and creates nothing', async () => {
  const codes = [
    await createShirt({ variants: [version(['S', 'Rouge']), version(['s', 'ROUGE'])] }),
    await createShirt({ variants: [version(['S'])] }),
    await createShirt({ variants: [version(['S', 'Rouge'], { barcode: '7' }), version(['M', 'Rouge'], { barcode: '7' })] }),
    await createShirt({ variants: [version(['S', 'Rouge'], { stock: 1.5 })] }),
    await createShirt({ options: ['Taille', 'taille'] }),
    await createShirt({ categoryId: 9999 }),
  ].map((r) => r.body.error.code)
  expect(codes).toEqual(['invalid_input', 'variant_incomplete', 'barcode_taken', 'quantity_not_whole', 'invalid_input', 'category_not_found'])
  expect((await pool.query('SELECT 1 FROM product_families')).rowCount).toBe(0)
})

it('renames every version at once, and leaves the old receipts as printed', async () => {
  const { id } = (await createShirt()).body
  const [s] = await till('search=t-shirt')
  const sale = await sell(s!.id)
  expect((await call('put', `/store/families/${id}`, { ...SHIRT, name: 'Maillot', options: ['Pointure', 'Couleur'] })).status).toBe(200)
  expect((await till('search=maillot')).map((v) => v.name)).toEqual(['Maillot (S, Rouge)', 'Maillot (M, Rouge)', 'Maillot (L, Rouge)'])
  expect((await call('get', `/tickets/${sale.body.id}`)).body.items[0].name).toBe('T-shirt (S, Rouge)')
})

it('keeps the unit of a family once any version is sold', async () => {
  const { id } = (await createShirt()).body
  const weighed = { ...SHIRT, soldBy: 'weight' }
  expect((await call('put', `/store/families/${id}`, weighed)).status).toBe(200)
  expect((await call('put', `/store/families/${id}`, SHIRT)).status).toBe(200)
  const [, , large] = await till('search=t-shirt')
  await sell(large!.id)
  expect((await call('put', `/store/families/${id}`, weighed)).body.error.code).toBe('sold_by_locked')
  expect((await family(id)).sold).toBe(true)
})

it('edits one version without letting it leave its family', async () => {
  const { id } = (await createShirt()).body
  const [s] = await till('search=t-shirt')
  const item = {
    name: 'Autre',
    categoryId: null,
    priceCents: 70_000,
    costCents: null,
    soldBy: 'weight',
    sku: 'TS',
    barcode: null,
    trackStock: false,
    lowStockAt: 2,
  }
  expect((await call('put', `/store/products/${s!.id}`, item)).status).toBe(200)
  const read = (await call('get', `/store/products/${s!.id}`)).body
  expect(read).toMatchObject({
    name: 'T-shirt (S, Rouge)',
    priceCents: 70_000,
    sku: 'TS',
    soldBy: 'unit',
    trackStock: true,
    lowStockAt: 2,
    familyId: id,
  })
  expect((await call('put', `/store/products/${s!.id}`, { ...item, lowStockAt: 1.5 })).body.error.code).toBe('quantity_not_whole')
})

it('adds a version later, never twice, not even an archived one', async () => {
  const { id } = (await createShirt()).body
  const add = (...values: string[]) => call('post', `/store/families/${id}/variants`, { variants: [version(values)] })
  expect((await add('S', 'Bleu')).status).toBe(201)
  const both = await Promise.all([add('M', 'Bleu'), add('M', 'Bleu')])
  expect(both.map((r) => r.status).sort()).toEqual([201, 409])
  const [s] = await till('search=t-shirt')
  await call('put', `/store/products/${s!.id}/archived`, { archived: true })
  expect((await add('s', 'rouge')).body.error.code).toBe('variant_exists')
  expect((await add('XL')).body.error.code).toBe('variant_incomplete')
  expect((await family(id)).variants).toHaveLength(5)
})

it('turns an item already in sale into the first version, with its stock and its past', async () => {
  const before = (await call('get', `/store/products/${RICE}`)).body
  await sell(RICE)
  const body = { options: ['Sac'], optionValues: ['5 lb'] }
  const res = await call('post', `/store/products/${RICE}/family`, body)
  expect(res.status).toBe(201)
  const { variants, sold } = await family(res.body.id)
  expect(sold).toBe(true)
  expect(variants).toMatchObject([{ id: RICE, optionValues: ['5 lb'], stock: before.stock - 1 }])
  expect((await call('post', `/store/products/${RICE}/family`, body)).body.error.code).toBe('already_variant')
  expect((await call('post', `/store/families/${res.body.id}/variants`, { variants: [version(['25 lb'])] })).status).toBe(201)
  expect((await till(`familyId=${res.body.id}`)).map((v) => v.name)).toEqual([`${before.name} (5 lb)`, `${before.name} (25 lb)`])
})

it('archives the whole family, and puts it back', async () => {
  const { id } = (await createShirt()).body
  expect((await call('put', `/store/families/${id}/archived`, { archived: true })).status).toBe(204)
  expect(await till('search=t-shirt')).toEqual([])
  await call('put', `/store/families/${id}/archived`, { archived: false })
  expect(await till('search=t-shirt')).toHaveLength(3)
})

it('is for managers, and only in their own business', async () => {
  const { id } = (await createShirt()).body
  const bodies: Array<['get' | 'post' | 'put', string, object]> = [
    ['post', '/store/families', { ...SHIRT, variants: VERSIONS }],
    ['get', `/store/families/${id}`, {}],
    ['put', `/store/families/${id}`, SHIRT],
    ['post', `/store/families/${id}/variants`, { variants: [version(['X', 'Y'])] }],
    ['put', `/store/families/${id}/archived`, { archived: true }],
    ['post', `/store/products/${RICE}/family`, { options: ['A'], optionValues: ['B'] }],
  ]
  for (const [method, path, body] of bodies) expect((await call(method, path, body, seller)).status).toBe(403)
  // The same family, handed to another business: nothing of it can be read or changed any more.
  const { rows } = await pool.query(`INSERT INTO businesses (name) VALUES ('Autre') RETURNING id`)
  await pool.query('UPDATE product_families SET business_id = $1', [rows[0].id])
  await pool.query('UPDATE products SET business_id = $1 WHERE family_id = $2', [rows[0].id, id])
  for (const [method, path, body] of bodies.slice(1, 5)) expect((await call(method, path, body)).status).toBe(404)
})
