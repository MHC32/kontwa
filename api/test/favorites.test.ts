import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { MAX_FAVORITES } from '../src/routes/catalog.js'

const RICE = 1
const app = createApp()
let owner = ''
let seller = ''
let second = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const as = (token: string, store?: number) => ({ Authorization: `Bearer ${token}`, ...(store ? { 'X-Store-Id': String(store) } : {}) })
const item = async (id: number, store = 1) => (await request(app).get(`/store/products/${id}`).set(as(owner, store))).body
/** The item as its sheet sends it back, with what changes. */
const save = async (id: number, over: object, store = 1) => {
  const { name, categoryId, basePriceCents, costCents, soldBy, sku, barcode, trackStock, lowStockAt, idealStock } = await item(id, store)
  const body = { name, categoryId, priceCents: basePriceCents, costCents, soldBy, sku, barcode, trackStock, lowStockAt, idealStock, ...over }
  return request(app).put(`/store/products/${id}`).set(as(owner, store)).send(body)
}
const tillFavorites = async (token = seller) =>
  ((await request(app).get('/products?favorite=true').set(as(token))).body.products as Array<{ id: number; favorite: boolean }>).map((p) => p.id)
/** New items written straight to the tables, favorites of one shop: `count` places taken. */
async function fillFavorites(count: number, store = 1) {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO products (business_id, name, price_cents) SELECT 1, 'Favori ' || n, 100 FROM generate_series(1, $1) n RETURNING id`,
    [count],
  )
  await pool.query(
    `INSERT INTO store_products (store_id, product_id, favorite) SELECT s.id, p, s.id = $2 FROM stores s, unnest($1::int[]) p WHERE s.business_id = 1`,
    [rows.map((r) => r.id), store],
  )
  return rows.map((r) => r.id)
}

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  second = (await request(app).post('/stores').set(as(owner)).send({ name: 'Solèy Jacmel', address: 'Jacmel' })).body.id
})
afterAll(() => pool.end())

describe('the favorites of a shop', () => {
  it('are ticked on the item sheet and read by the till of that shop only', async () => {
    expect((await item(RICE)).favorite).toBe(false)
    expect((await save(RICE, { favorite: true })).status).toBe(200)
    expect((await item(RICE)).favorite).toBe(true)
    expect((await item(RICE)).stores).toMatchObject([
      { storeId: 1, favorite: true },
      { storeId: second, favorite: false },
    ])
    expect(await tillFavorites()).toEqual([RICE])
    const all = (await request(app).get('/products?limit=500').set(as(seller))).body.products as Array<{ id: number; favorite: boolean }>
    expect(all.find((p) => p.id === RICE)?.favorite).toBe(true)
    expect(all.filter((p) => p.favorite)).toHaveLength(1)
    expect((await request(app).get('/products?favorite=false').set(as(seller))).status).toBe(400) // never read as true
  })

  it('stay as they are when a sheet does not send them', async () => {
    await save(RICE, { favorite: true })
    expect((await save(RICE, { name: 'Riz long' })).status).toBe(200)
    expect((await item(RICE)).favorite).toBe(true)
    expect((await save(RICE, { favorite: false })).status).toBe(200)
    expect(await tillFavorites()).toEqual([])
  })

  it('can be given to a new item, in the open shop', async () => {
    const created = await request(app).post('/store/products').set(as(owner)).send({
      name: 'Cola',
      categoryId: null,
      priceCents: 5000,
      costCents: null,
      soldBy: 'unit',
      sku: null,
      barcode: null,
      trackStock: false,
      lowStockAt: null,
      stock: 0,
      favorite: true,
    })
    expect(created.status).toBe(201)
    expect((await item(created.body.id)).stores).toMatchObject([
      { storeId: 1, favorite: true },
      { storeId: second, favorite: false },
    ])
  })

  it(`are ${MAX_FAVORITES} at most per shop, with a clear refusal`, async () => {
    await fillFavorites(MAX_FAVORITES)
    const refused = await save(RICE, { favorite: true })
    expect(refused.status).toBe(422)
    expect(refused.body.error).toMatchObject({ code: 'too_many_favorites', message: expect.stringContaining('30 favoris au plus') })
    expect((await item(RICE)).favorite).toBe(false) // nothing of the sheet was saved
    expect((await save(RICE, { favorite: true }, second)).status).toBe(200) // the other shop has its own
  })

  it('never go past the limit when two managers tick the last one at once', async () => {
    await fillFavorites(MAX_FAVORITES - 1)
    const both = await Promise.all([save(RICE, { favorite: true }), save(2, { favorite: true })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 422])
    expect((await pool.query('SELECT count(*)::int AS n FROM store_products WHERE store_id = 1 AND favorite')).rows[0].n).toBe(MAX_FAVORITES)
  })

  it('leave the favorites when archived or not sold in the shop, which frees their place', async () => {
    const [first] = await fillFavorites(MAX_FAVORITES)
    await request(app).put(`/store/products/${first}/archived`).set(as(owner)).send({ archived: true })
    expect((await save(RICE, { favorite: true })).status).toBe(200)
    await request(app).put(`/store/products/${RICE}/stores/1`).set(as(owner)).send({ priceCents: null, lowStockAt: null, available: false })
    expect((await item(RICE)).favorite).toBe(false)
    await request(app).put(`/store/products/${first}/archived`).set(as(owner)).send({ archived: false })
    expect((await item(first!)).favorite).toBe(false) // back in sale, not back among the favorites
  })

  it('are never given to an item the till does not show', async () => {
    await request(app).put(`/store/products/${RICE}/archived`).set(as(owner)).send({ archived: true })
    expect((await save(RICE, { favorite: true })).status).toBe(200) // a sheet opened before it was archived
    await request(app).put(`/store/products/2/stores/1`).set(as(owner)).send({ priceCents: null, lowStockAt: null, available: false })
    expect((await save(2, { favorite: true })).status).toBe(200)
    expect((await pool.query('SELECT count(*)::int AS n FROM store_products WHERE favorite')).rows[0].n).toBe(0)
  })

  it('leave with every version of a family archived', async () => {
    const version = (optionValues: string[]) => ({
      optionValues,
      priceCents: 500,
      costCents: null,
      sku: null,
      barcode: null,
      lowStockAt: null,
      stock: 0,
    })
    const family = { name: 'T-shirt', categoryId: null, soldBy: 'unit', trackStock: false, options: ['Taille'] }
    const { id } = (
      await request(app)
        .post('/store/families')
        .set(as(owner))
        .send({ ...family, variants: [version(['S']), version(['M'])] })
    ).body
    const { rows } = await pool.query<{ id: number }>('SELECT id FROM products WHERE family_id = $1 ORDER BY id', [id])
    for (const v of rows) expect((await save(v.id, { favorite: true })).status).toBe(200)
    expect(await tillFavorites()).toHaveLength(2)
    expect((await request(app).put(`/store/families/${id}/archived`).set(as(owner)).send({ archived: true })).status).toBe(204)
    expect((await pool.query('SELECT count(*)::int AS n FROM store_products WHERE favorite')).rows[0].n).toBe(0)
  })
})

describe('the favorites in the catalog file', () => {
  const send = (csv: string, dryRun = false) => request(app).post('/store/products/import').set(as(owner)).send({ csv, dryRun })

  it('come out and go back in', async () => {
    await save(RICE, { favorite: true })
    const file = (await request(app).get('/store/products/export').set(as(owner))).text
    const [header, ...lines] = file
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n')
    expect(header!.split(';').at(-1)).toBe('Favori')
    expect(lines.filter((l) => l.endsWith(';oui'))).toHaveLength(1)
    expect((await send(`Code;Nom;Favori\r\n${RICE};Riz;non\r\n2;Huile;oui\r\n`)).body).toMatchObject({ updated: 2, saved: true })
    expect(await tillFavorites()).toEqual([2])
  })

  it('change nothing when the column is not there, and an empty cell is no', async () => {
    await save(RICE, { favorite: true })
    await send(`Code;Nom\r\n${RICE};Riz\r\n`)
    expect((await item(RICE)).favorite).toBe(true)
    await send(`Code;Nom;Favori\r\n${RICE};Riz;\r\n`)
    expect((await item(RICE)).favorite).toBe(false)
  })

  it('are never given to an archived item', async () => {
    await request(app).put(`/store/products/${RICE}/archived`).set(as(owner)).send({ archived: true })
    expect((await send(`Code;Nom;Favori\r\n${RICE};Riz;oui\r\n`)).body.saved).toBe(true)
    expect((await item(RICE)).favorite).toBe(false)
  })

  it('are counted once the whole file is read', async () => {
    const [first] = await fillFavorites(MAX_FAVORITES)
    // A place given back further down the file: accepted.
    expect((await send(`Code;Nom;Favori\r\n${RICE};Riz;oui\r\n${first};Favori 1;non\r\n`)).body.saved).toBe(true)
    const over = await send(`Code;Nom;Favori\r\n2;Huile;oui\r\n`, true)
    expect(over.body.error.code).toBe('too_many_favorites')
  })
})
