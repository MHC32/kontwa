import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { averageCostCents, spreadCosts } from '../src/cost.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { normalizePhone } from '../src/phone.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // sold by the unit, 40 on the shelf, cost 600
const OIL = 2
let owner = ''
let seller = ''
let second = 0
let supplier = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const headers = (token: string, store: number) => ({ Authorization: `Bearer ${token}`, 'X-Store-Id': String(store) })
const get = async (path: string, store = 1) => (await request(app).get(path).set(headers(owner, store))).body
const send = (method: 'post' | 'put', path: string, body: object = {}, store = 1, token = owner) =>
  request(app)[method](path).set(headers(token, store)).send(body)
const item = (productId: number, store = 1) => get(`/store/products/${productId}`, store)
const order = (over: object = {}) => ({
  clientId: randomUUID(),
  supplierId: supplier,
  items: [{ productId: RICE, packs: 2, packSize: 10, packCostCents: 700_000 }],
  ...over,
})
/** An order already sent to the supplier. */
const placed = async (over: object = {}, store = 1) => {
  const { id } = (await send('post', '/purchase-orders', order(over), store)).body
  expect((await send('post', `/purchase-orders/${id}/order`, {}, store)).status).toBe(204)
  return id as number
}
const receive = (id: number, items: object[], clientId = randomUUID(), store = 1) =>
  send('post', `/purchase-orders/${id}/receive`, { clientId, items }, store)

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  second = (await send('post', '/stores', { name: 'Solèy Jacmel', address: '' })).body.id
  supplier = (await send('post', '/suppliers', { name: 'Dépôt Lakay', phone: '3700 0101' })).body.id
})
afterAll(() => pool.end())

describe('the average cost', () => {
  it.each([
    ['half and half', { quantity: 10, costCents: 60_000 }, { quantity: 10, totalCents: 700_000 }, 65_000],
    ['nothing left', { quantity: 0, costCents: 60_000 }, { quantity: 10, totalCents: 700_000 }, 70_000],
    ['sold before it was counted', { quantity: -8, costCents: 60_000 }, { quantity: 10, totalCents: 700_000 }, 70_000],
    ['cost never known', { quantity: 10, costCents: null }, { quantity: 10, totalCents: 700_000 }, 70_000],
    ['a free delivery', { quantity: 10, costCents: 60_000 }, { quantity: 10, totalCents: 0 }, 30_000],
    ['a case that does not divide evenly', { quantity: 0, costCents: null }, { quantity: 3, totalCents: 1_000 }, 333],
  ])('%s', (_, before, received, expected) => expect(averageCostCents(before, received)).toBe(expected))
})

it.each([
  ['3700 0101', '+50937000101'],
  ['509-3700-0101', '+50937000101'],
  ['+1 (305) 555 0101', '+13055550101'],
  ['0033 6 12 34 56 78', '+33612345678'],
  ['123', null],
  ['37 00 01 0', null],
])('reads the phone number %s', (typed, stored) => expect(normalizePhone(typed)).toBe(stored))

describe('suppliers', () => {
  it('keeps one supplier per name, and a phone number in one form', async () => {
    const [row] = (await get('/suppliers')).suppliers
    expect(row).toMatchObject({ name: 'Dépôt Lakay', phone: '+50937000101', openCount: 0, boughtCents: 0 })
    expect((await send('post', '/suppliers', { name: 'dépôt lakay', phone: '' })).body.error.code).toBe('supplier_exists')
    expect((await send('post', '/suppliers', { name: 'Autre', phone: '12' })).status).toBe(400)
  })

  it('an archived one takes no new order', async () => {
    await send('put', `/suppliers/${supplier}/archived`, { archived: true })
    expect((await send('post', '/purchase-orders', order())).body.error.code).toBe('supplier_not_found')
  })

  it('remembers the case and the price, and suggests what is missing', async () => {
    await placed()
    expect((await get(`/suppliers/${supplier}/items`)).items).toMatchObject([
      { productId: RICE, packSize: 10, packCostCents: 700_000, suggestedPacks: 0 },
    ])
    await send('post', `/store/products/${RICE}/stock`, { reason: 'count', quantity: 3 })
    const [rice] = (await get(`/suppliers/${supplier}/items`)).items
    expect(rice.suggestedPacks).toBe(Math.ceil((2 * rice.lowStockAt - 3) / 10))
    await send('put', `/store/products/${RICE}/stores/1`, { priceCents: null, lowStockAt: rice.lowStockAt, idealStock: 60, available: true })
    expect((await get(`/suppliers/${supplier}/items`)).items[0].suggestedPacks).toBe(6) // 57 missing, by cases of 10
  })
})

describe('orders', () => {
  it('turns cases into units, and the cost into an average', async () => {
    const id = await placed()
    expect((await item(RICE)).stock).toBe(40) // ordered is not received
    expect((await receive(id, [{ productId: RICE, packs: 2, packCostCents: 700_000 }])).status).toBe(204)
    expect(await item(RICE)).toMatchObject({ stock: 60, costCents: Math.round((40 * 60_000 + 20 * 70_000) / 60) })
    expect(await get(`/purchase-orders/${id}`)).toMatchObject({ status: 'closed', items: [{ receivedPacks: 2 }] })
    const [move] = (await get(`/stock/movements?productId=${RICE}`)).movements
    expect(move).toMatchObject({ reason: 'receipt', quantity: 20, orderId: id, supplierName: 'Dépôt Lakay' })
    expect((await get('/suppliers')).suppliers[0].boughtCents).toBe(1_400_000)
  })

  it('counts the transport in what the goods cost, not in what the supplier got', async () => {
    const id = await placed({
      items: [
        { productId: RICE, packs: 1, packSize: 10, packCostCents: 600_000 },
        { productId: OIL, packs: 1, packSize: 10, packCostCents: 200_000 },
      ],
    })
    await pool.query('UPDATE products SET cost_cents = NULL WHERE id = ANY($1::int[])', [[RICE, OIL]])
    const body = {
      clientId: randomUUID(),
      items: [
        { productId: RICE, packs: 1, packCostCents: 600_000 },
        { productId: OIL, packs: 1, packCostCents: 200_000 },
      ],
      costs: [
        { label: 'Transport', amountCents: 50_000 },
        { label: 'Douane', amountCents: 30_000 },
      ],
    }
    expect((await send('post', `/purchase-orders/${id}/receive`, body)).status).toBe(204)
    const costs = [(await item(RICE)).costCents, (await item(OIL)).costCents]
    expect(costs).toEqual([averageCostCents({ quantity: 0, costCents: null }, { quantity: 10, totalCents: 660_000 }), 22_000])
    const { receipts } = await get(`/purchase-orders/${id}`)
    expect(receipts).toMatchObject([{ totalCents: 800_000, costs: body.costs }])
    expect((await get('/suppliers')).suppliers[0].boughtCents).toBe(800_000)
    expect(
      spreadCosts(
        [
          { totalCents: 0, quantity: 1 },
          { totalCents: 0, quantity: 3 },
        ],
        100,
      ),
    ).toEqual([25, 75]) // a gift still travels
  })

  it('gives the order as a file', async () => {
    const id = await placed()
    const file = await request(app).get(`/purchase-orders/${id}/export`).set('Authorization', `Bearer ${owner}`)
    expect(file.text).toContain(';2;10;20;7000,00;14000,00')
    expect((await request(app).get('/purchase-orders/999999/export').set('Authorization', `Bearer ${owner}`)).status).toBe(404)
  })

  it('takes a delivery in several times, at the price really paid', async () => {
    const id = await placed()
    await receive(id, [{ productId: RICE, packs: 1, packCostCents: 600_000 }])
    expect(await get(`/purchase-orders/${id}`)).toMatchObject({ status: 'ordered', partlyReceived: true, items: [{ packs: 2, receivedPacks: 1 }] })
    expect((await item(RICE)).costCents).toBe(60_000)
    expect((await receive(id, [{ productId: RICE, packs: 2, packCostCents: 600_000 }])).body.error.code).toBe('received_too_many')
    expect((await item(RICE)).stock).toBe(50)
    await send('post', `/purchase-orders/${id}/close`) // the last case will never come
    expect((await get(`/purchase-orders/${id}`)).status).toBe('closed')
  })

  it('averages over every shop and the goods on the road', async () => {
    await send('post', '/stock/transfers', { clientId: randomUUID(), toStoreId: second, items: [{ productId: RICE, quantity: 30 }] })
    const id = await placed({}, second)
    await receive(id, [{ productId: RICE, packs: 2, packCostCents: 700_000 }], randomUUID(), second)
    expect((await item(RICE)).costCents).toBe(Math.round((40 * 60_000 + 20 * 70_000) / 60))
    expect([(await item(RICE)).stock, (await item(RICE, second)).stock]).toEqual([10, 20])
  })

  it('counts a delivery sent twice once, even when it closed the order', async () => {
    const id = await placed()
    const clientId = randomUUID()
    const same = () => receive(id, [{ productId: RICE, packs: 2, packCostCents: 700_000 }], clientId)
    expect((await Promise.all([same(), same(), same()])).map((r) => r.status)).toEqual([204, 204, 204])
    expect((await item(RICE)).stock).toBe(60)
  })

  it('two different deliveries at the same moment cannot exceed the order', async () => {
    const id = await placed()
    const all = () => receive(id, [{ productId: RICE, packs: 2, packCostCents: 700_000 }])
    const answers = await Promise.all([all(), all()])
    expect(answers.map((r) => r.status).sort()).toEqual([204, 409])
    expect((await item(RICE)).stock).toBe(60)
  })

  it('two orders of the same items received at once both count in the average', async () => {
    const items = [RICE, OIL].map((productId) => ({ productId, packs: 1, packSize: 10, packCostCents: 700_000 }))
    const ids = [await placed({ items }), await placed({ items: items.toReversed() })]
    const delivered = items.map(({ packSize: _, ...i }) => i)
    const answers = await Promise.all([receive(ids[0]!, delivered), receive(ids[1]!, delivered.toReversed())])
    expect(answers.map((r) => r.status)).toEqual([204, 204])
    expect((await item(RICE)).stock).toBe(60)
    expect(Math.abs((await item(RICE)).costCents - (40 * 60_000 + 20 * 70_000) / 60)).toBeLessThanOrEqual(1)
  })

  it('changes only while it is a draft', async () => {
    const { id } = (await send('post', '/purchase-orders', order())).body
    const edited = order({ note: 'Avant midi', items: [{ productId: OIL, packs: 3, packSize: 12, packCostCents: 500_000 }] })
    expect((await send('put', `/purchase-orders/${id}`, edited)).status).toBe(200)
    expect(await get(`/purchase-orders/${id}`)).toMatchObject({ note: 'Avant midi', totalCents: 1_500_000, items: [{ productId: OIL, packs: 3 }] })
    await send('post', `/purchase-orders/${id}/order`)
    expect((await send('put', `/purchase-orders/${id}`, edited)).body.error.code).toBe('order_status')
    await send('post', `/purchase-orders/${id}/close`)
    expect((await get(`/purchase-orders/${id}`)).status).toBe('cancelled') // nothing had arrived
  })

  it('refuses what cannot be counted, what was not ordered, and other people’s orders', async () => {
    expect(
      (await send('post', '/purchase-orders', order({ items: [{ productId: 14, packs: 1, packSize: 1, packCostCents: 1 }] }))).body.error.code,
    ).toBe('stock_not_tracked')
    expect(
      (await send('post', '/purchase-orders', order({ items: [{ productId: RICE, packs: 1, packSize: 1.5, packCostCents: 1 }] }))).body.error.code,
    ).toBe('quantity_not_whole')
    const id = await placed()
    expect((await receive(id, [{ productId: OIL, packs: 1, packCostCents: 1 }])).body.error.code).toBe('not_ordered')
    expect(
      (
        await send(
          'post',
          `/purchase-orders/${id}/receive`,
          { clientId: randomUUID(), items: [{ productId: RICE, packs: 1, packCostCents: 1 }] },
          second,
        )
      ).status,
    ).toBe(404)
    expect((await send('post', '/purchase-orders', order(), 1, seller)).status).toBe(403)
    const other = await strangerShop()
    const { rows } = await pool.query('INSERT INTO suppliers (business_id, name) SELECT business_id, $2 FROM stores WHERE id = $1 RETURNING id', [
      other.storeId,
      'Ailleurs',
    ])
    expect((await send('post', '/purchase-orders', order({ supplierId: rows[0].id }))).status).toBe(422)
  })
})
