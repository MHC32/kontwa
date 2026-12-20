import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { parseCsv } from '../src/csv.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { ean13 } from '../src/routes/catalog-files.js'

const app = createApp()
let seller = ''
let owner = ''
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const send = async (csv: string, dryRun = false, token = owner) => request(app).post('/store/products/import').set(as(token)).send({ csv, dryRun })
const file = async () => (await request(app).get('/store/products/export').set(as(owner))).text
const item = async (name: string) =>
  (
    await pool.query(
      `SELECT p.id, p.price_cents, p.cost_cents, p.sold_by, p.sku, p.barcode, p.track_stock, p.description, c.name AS category,
              sp.stock::float AS stock, sp.low_stock_at::float AS low
       FROM products p JOIN store_products sp ON sp.product_id = p.id LEFT JOIN categories c ON c.id = p.category_id WHERE p.name = $1`,
      [name],
    )
  ).rows[0]
const snapshot = async () => (await pool.query('SELECT * FROM products p JOIN store_products sp ON sp.product_id = p.id ORDER BY p.id')).rows

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
})
afterAll(() => pool.end())

describe('parseCsv', () => {
  it('reads what spreadsheets write', () => {
    expect(parseCsv('\uFEFFNom;Prix\r\n"Riz ""long"" ; 5 lb";"1 250,50"\r\n\r\n')).toEqual([
      ['Nom', 'Prix'],
      ['Riz "long" ; 5 lb', '1 250,50'],
    ])
    expect(parseCsv('Nom,Note\nSel,"deux\nlignes"')).toEqual([
      ['Nom', 'Note'],
      ['Sel', 'deux\nlignes'],
    ])
    expect(parseCsv("Nom\tPrix\n'-Promo\t5")[1]).toEqual(['-Promo', '5'])
  })
})

it('puts back the file it gave, and changes nothing', async () => {
  const before = await snapshot()
  const back = await send(await file())
  expect(back.body).toEqual({ created: 0, updated: before.length, errors: [], saved: true })
  expect(await snapshot()).toEqual(before)
})

it('creates and updates in one go, with the missing category, and leaves the stock of what exists', async () => {
  const rice = await item('Riz 5 lb')
  const csv = [
    'nom,référence,prix htg,coût htg,catégorie,stock,alerte,vendu,description',
    `Riz 5 lb,${rice.sku},800,600,Épicerie,999,7,unité,Riz local`,
    'Clou,CL-1,"1 250,50",,Quincaillerie,"2,5",1,kg,',
    'Marteau,,400,,quincaillerie,3,,,',
  ].join('\n')
  const trial = await send(csv, true)
  expect(trial.body).toEqual({ created: 2, updated: 1, errors: [], saved: false })
  expect(await item('Clou')).toBeUndefined()
  expect((await send(csv)).body).toMatchObject({ created: 2, updated: 1, saved: true })
  expect(await item('Riz 5 lb')).toMatchObject({ price_cents: 80_000, low: 7, stock: rice.stock, barcode: rice.barcode, description: 'Riz local' })
  expect(await item('Clou')).toMatchObject({ price_cents: 125_050, cost_cents: null, sold_by: 'weight', stock: 2.5, category: 'Quincaillerie' })
  expect(await item('Marteau')).toMatchObject({ category: 'Quincaillerie', stock: 3, track_stock: true })
})

it('names every bad line, and then writes none of them', async () => {
  const before = await snapshot()
  const csv = [
    'Code;Nom;Prix HTG;Référence;Stock;Suivre le stock',
    ';Bon;100;;1;oui',
    ';;100;;1;oui',
    ';Cher;beaucoup;;1;oui',
    ';Doublon;100;RIZ-5LB;1;oui',
    '99999;Fantôme;100;;;oui',
    ';Demi;100;;1,5;oui',
    ';Peut-être;100;;1;bof',
    ';Gratuit;0;;1;oui',
  ].join('\n')
  const { body } = await send(csv)
  expect(body.saved).toBe(false)
  // The fourth one has the reference of an item already there: it is that item.
  expect(body.errors.map((e: { line: number }) => e.line)).toEqual([3, 4, 6, 7, 8, 9])
  expect(await snapshot()).toEqual(before)
  expect((await pool.query('SELECT 1 FROM stock_movements WHERE product_id > 14')).rowCount).toBe(0)
})

it('never renames one version of an item, nor gives a stock to a composite one', async () => {
  const call = (method: 'post' | 'put', path: string, body: object) => request(app)[method](path).set(as(owner)).send(body)
  await call('post', '/store/products/2/family', { options: ['Format'], optionValues: ['1 L'] })
  const basket = {
    name: 'Panier',
    categoryId: null,
    priceCents: 90_000,
    costCents: null,
    soldBy: 'unit',
    sku: 'PAN',
    barcode: null,
    trackStock: false,
    lowStockAt: null,
  }
  const made = await call('post', '/store/products', { ...basket, stock: 0, components: [{ productId: 1, quantity: 1 }] })
  expect(made.status).toBe(201)
  const csv = `Code;Nom;Prix HTG;Coût HTG;Suivre le stock\n2;Autre;470;;non\n${made.body.id};Panier;950;5;oui`
  expect((await send(csv)).body).toMatchObject({ updated: 2, errors: [] })
  expect(await item('Huile 1 L (1 L)')).toMatchObject({ price_cents: 47_000, track_stock: true })
  expect(await item('Panier')).toMatchObject({ price_cents: 95_000, track_stock: false, cost_cents: null })
})

it('gives a barcode of the shop to the items without one, and only to them', async () => {
  expect(ean13('400638133393')).toBe('4006381333931') // the example of the standard
  await pool.query(`UPDATE products SET barcode = NULL WHERE id = 2`)
  const had = await item('Riz 5 lb')
  const give = (token: string) =>
    request(app)
      .post('/store/products/barcodes')
      .set(as(token))
      .send({ productIds: [1, 2, 999] })
  expect((await give(seller)).status).toBe(403)
  expect((await give(owner)).body.products).toEqual([
    { id: 1, barcode: had.barcode },
    { id: 2, barcode: ean13('290000000002') },
  ])
  const found = await request(app)
    .get(`/products?search=${ean13('290000000002')}`)
    .set(as(seller))
  expect(found.body.products).toMatchObject([{ id: 2 }])
})

it('refuses a file it cannot read, and anyone but a manager', async () => {
  expect((await send('Article;Prix\nSel;5')).body.error.code).toBe('no_name_column')
  expect((await send('Nom;Prix')).body.error.code).toBe('empty_file')
  expect((await send('Nom\nSel', true, seller)).status).toBe(403)
  expect((await request(app).get('/store/products/export').set(as(seller))).status).toBe(403)
  const many = `Nom\n${Array.from({ length: 2001 }, (_, i) => `A${i}`).join('\n')}`
  expect((await send(many)).body.error.code).toBe('too_many_rows')
})
