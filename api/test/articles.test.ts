import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

// Seed: 1 = Riz 5 lb (750 HTG, SKU RIZ-5LB, barcode 2000000000015), 13 = Riz en vrac (120 HTG/kg, weight),
// 14 = Recharge téléphone (price typed at the till, no stock tracking).
const RICE = 1
const BULK_RICE = 13
const TOP_UP = 14

const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
let cardId = 0
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const sell = (items: object[], payments: object[] = [{ methodId: cashId, tenderedCents: 10_000_000 }], clientId = randomUUID()) =>
  request(app).post('/tickets').set(as(seller)).send({ clientId, items, payments })
const stockOf = async (id: number) =>
  (await pool.query('SELECT stock::float AS stock FROM store_products WHERE product_id = $1', [id])).rows[0].stock as number
const search = async (q: string) =>
  (
    (
      await request(app)
        .get(`/products?search=${encodeURIComponent(q)}`)
        .set(as(seller))
    ).body.products as Array<{ id: number }>
  ).map((p) => p.id)

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  const methods = (await pool.query<{ id: number; kind: string }>('SELECT id, kind FROM payment_methods')).rows
  cashId = methods.find((m) => m.kind === 'cash')!.id
  cardId = methods.find((m) => m.kind === 'card')!.id
})

afterAll(() => pool.end())

describe('sold by weight', () => {
  it('0,75 kg at 120 HTG/kg costs 90 HTG and takes 0,75 kg off the stock', async () => {
    const before = await stockOf(BULK_RICE)
    const res = await sell([{ productId: BULK_RICE, quantity: 0.75 }])
    expect(res.status).toBe(201)
    expect(res.body.totalCents).toBe(9_000)
    expect(res.body.items).toMatchObject([{ productId: BULK_RICE, quantity: 0.75, lineTotalCents: 9_000 }])
    expect(await stockOf(BULK_RICE)).toBe(before - 0.75)
  })

  it('the ticket total is the sum of the lines already rounded to the cent', async () => {
    // 0,333 kg × 120 HTG = 39,96 HTG, plus one Riz 5 lb.
    const res = await sell([
      { productId: BULK_RICE, quantity: 0.333 },
      { productId: RICE, quantity: 1 },
    ])
    expect(res.body.totalCents).toBe(3_996 + 75_000)
  })

  it('a unit item refuses a decimal quantity', async () => {
    const res = await sell([{ productId: RICE, quantity: 1.5 }])
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('quantity_not_whole')
  })

  it('refuses more than 3 decimals', async () => {
    expect((await sell([{ productId: BULK_RICE, quantity: 0.0001 }])).status).toBe(400)
  })

  it('refunds part of a weighed line', async () => {
    const id = (await sell([{ productId: BULK_RICE, quantity: 0.75 }])).body.id
    const refund = (quantity: number) =>
      request(app)
        .post(`/tickets/${id}/refund`)
        .set(as(owner))
        .send({ clientId: randomUUID(), items: [{ productId: BULK_RICE, quantity }] })
    const first = await refund(0.25)
    expect(first.status).toBe(201)
    expect(first.body.totalCents).toBe(3_000)
    expect((await refund(0.5)).status).toBe(201)
    expect((await refund(0.001)).status).toBe(422)
  })
})

describe('price typed at the till', () => {
  it('sells an item without a price at the price the till sends', async () => {
    const res = await sell([{ productId: TOP_UP, quantity: 1, unitPriceCents: 25_000 }])
    expect(res.status).toBe(201)
    expect(res.body.totalCents).toBe(25_000)
  })

  it('refuses an item without a price when the till sends none', async () => {
    const res = await sell([{ productId: TOP_UP, quantity: 1 }])
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('price_required')
  })

  it('refuses a typed price on an item that has its own price', async () => {
    const res = await sell([{ productId: RICE, quantity: 1, unitPriceCents: 100 }])
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('price_not_editable')
  })
})

describe('cost', () => {
  it('copies the cost on the ticket line, and never shows it to the till', async () => {
    await pool.query('UPDATE products SET cost_cents = 60000 WHERE id = $1', [RICE])
    const res = await sell([{ productId: RICE, quantity: 2 }])
    await pool.query('UPDATE products SET cost_cents = 99000 WHERE id = $1', [RICE])
    const line = (await pool.query('SELECT cost_cents FROM ticket_items WHERE ticket_id = $1', [res.body.id])).rows[0]
    expect(line.cost_cents).toBe(60_000)
    expect(JSON.stringify(res.body)).not.toContain('cost')
    const products = (await request(app).get('/products?search=riz').set(as(seller))).body.products
    expect(JSON.stringify(products)).not.toContain('cost')
  })
})

describe('archived items', () => {
  it('cannot be sold, disappear from the till, and stay readable on old tickets', async () => {
    const items = [{ productId: RICE, quantity: 1 }]
    const old = await sell(items)
    await pool.query('UPDATE products SET archived_at = now() WHERE id = $1', [RICE])
    const res = await sell(items)
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('product_archived')
    expect(await search('riz')).not.toContain(RICE)
    // The till resends the old sale: it is still there, with its item.
    const replay = await sell(items, [{ methodId: cashId, tenderedCents: 10_000_000 }], old.body.clientId)
    expect(replay.status).toBe(200)
    expect(replay.body.items[0]).toMatchObject({ name: 'Riz 5 lb' })
  })
})

describe('catalogue at the till', () => {
  it('finds an item by name, SKU or barcode', async () => {
    expect(await search('vrac')).toEqual([BULK_RICE])
    expect(await search('riz-5lb')).toEqual([RICE])
    expect(await search('2000000000015')).toEqual([RICE])
  })

  it('filters by category and lists the categories', async () => {
    const categories = (await request(app).get('/categories').set(as(seller))).body.categories as Array<{
      id: number
      name: string
      itemCount: number
    }>
    const drinks = categories.find((c) => c.name === 'Boissons')!
    expect(drinks.itemCount).toBe(2)
    const res = await request(app).get(`/products?categoryId=${drinks.id}`).set(as(seller))
    expect(res.body.products.map((p: { name: string }) => p.name)).toEqual(['Eau 1,5 L', 'Jus de fruit 1 L'])
  })

  it('shows how each item is sold', async () => {
    const products = (await request(app).get('/products?search=riz').set(as(seller))).body.products
    expect(products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: BULK_RICE, soldBy: 'weight', priceCents: 12_000 }),
        expect.objectContaining({ id: RICE, soldBy: 'unit', sku: 'RIZ-5LB', barcode: '2000000000015' }),
      ]),
    )
  })
})

describe('cash rounding down to nothing', () => {
  it('writes no zero cash line when the card leaves less than half a coin', async () => {
    // 0,75 kg = 90 HTG ; the card pays 88,50 HTG, 1,50 HTG is left, rounded to the nearest 5 HTG = 0.
    const res = await sell(
      [{ productId: BULK_RICE, quantity: 0.75 }],
      [
        { methodId: cardId, amountCents: 8_850 },
        { methodId: cashId, tenderedCents: 0 },
      ],
    )
    expect(res.status).toBe(201)
    expect(res.body.payments).toMatchObject([{ kind: 'card', amountCents: 8_850 }])
    expect(res.body.roundingCents).toBe(-150)
  })
})
