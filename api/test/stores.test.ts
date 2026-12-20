import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { installTill, strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG, 40 in the first shop
let owner = ''
let seller = ''
let second = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const as = (token: string, store?: number) => ({ Authorization: `Bearer ${token}`, ...(store ? { 'X-Store-Id': String(store) } : {}) })
const get = (path: string, token = owner, store?: number) => request(app).get(path).set(as(token, store))
const send = (method: 'post' | 'put', path: string, body: object, token = owner, store?: number) =>
  request(app)[method](path).set(as(token, store)).send(body)
const item = async (id: number, store: number) => (await get(`/store/products/${id}`, owner, store)).body
const sell = async (store: number, productId: number, quantity: number, token = owner) => {
  const cash = (await get('/payment-methods', token, store)).body.paymentMethods.find((m: { kind: string }) => m.kind === 'cash').id
  return send(
    'post',
    '/tickets',
    { clientId: randomUUID(), items: [{ productId, quantity }], payments: [{ methodId: cash, tenderedCents: 50_000_000 }] },
    token,
    store,
  )
}
const hire = async (over: object, token = owner, store?: number) =>
  send(
    'post',
    '/employees',
    { fullName: 'Rose', role: 'seller', email: null, phone: null, commissionRate: 0, password: null, pin: '4321', ...over },
    token,
    store,
  )

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  second = (await send('post', '/stores', { name: 'Solèy Jacmel', address: 'Jacmel' })).body.id
})
afterAll(() => pool.end())

describe('a second shop', () => {
  it('only the owner opens one', async () => {
    expect((await send('post', '/stores', { name: 'X', address: '' }, seller)).status).toBe(403)
    expect((await get('/me')).body.stores.map((s: { name: string }) => s.name)).toEqual(['Boutik Solèy', 'Solèy Jacmel'])
  })

  it('sells the same items with empty shelves, and takes the same payments', async () => {
    expect(await item(RICE, second)).toMatchObject({ name: 'Riz 5 lb', priceCents: 75_000, stock: 0 })
    const kinds = (await get('/payment-methods', owner, second)).body.paymentMethods.map((m: { kind: string }) => m.kind)
    expect(kinds).toEqual(['cash', 'card', 'mobile', 'store_card'])
  })

  it('has its own stock and its own tickets', async () => {
    await send('post', `/store/products/${RICE}/stock`, { reason: 'receipt', quantity: 10 }, owner, second)
    expect((await sell(second, RICE, 4)).status).toBe(201)
    expect((await item(RICE, second)).stock).toBe(6)
    expect((await item(RICE, 1)).stock).toBe(40)
    expect((await get('/store/tickets', owner, second)).body.total).toBe(1)
    expect((await get('/store/tickets', owner, 1)).body.total).toBe(0)
  })

  it('can charge its own price, and not sell an item at all', async () => {
    const here = (body: object) => send('put', `/store/products/${RICE}/stores/${second}`, body)
    expect((await here({ priceCents: 80_000, lowStockAt: 3, available: true })).status).toBe(204)
    expect((await sell(second, RICE, 1)).body.totalCents).toBe(80_000)
    expect((await sell(1, RICE, 1)).body.totalCents).toBe(75_000)
    expect((await item(RICE, second)).stores).toMatchObject([
      { storeId: 1, priceCents: null, available: true },
      { storeId: second, priceCents: 80_000, lowStockAt: 3 },
    ])
    await here({ priceCents: null, lowStockAt: null, available: false })
    expect((await sell(second, RICE, 1)).body.error.code).toBe('product_archived')
    const shelf = (await get('/products', owner, second)).body.products as Array<{ id: number }>
    expect(shelf.some((p) => p.id === RICE)).toBe(false)
    expect((await sell(1, RICE, 1)).status).toBe(201)
  })

  it('a new item reaches every shop, with the stock typed for the open one only', async () => {
    const fields = { name: 'Bougie', categoryId: null, priceCents: 5_000, costCents: null, soldBy: 'unit', sku: null, barcode: null }
    const { id } = (await send('post', '/store/products', { ...fields, trackStock: true, lowStockAt: null, stock: 12 }, owner, second)).body
    expect((await item(id, second)).stock).toBe(12)
    expect((await item(id, 1)).stock).toBe(0)
  })

  it('a store card works in both, and the history says where', async () => {
    const card = (await send('post', '/store-cards', { holderName: 'Cliente', pin: '8642' })).body
    const methods = async (store: number) => (await get('/payment-methods', owner, store)).body.paymentMethods as Array<{ id: number; kind: string }>
    const cash = (await methods(1)).find((m) => m.kind === 'cash')!.id
    await send('post', `/store-cards/${card.id}/top-ups`, { clientId: randomUUID(), amountCents: 100_000, methodId: cash })
    const cardMethod = (await methods(second)).find((m) => m.kind === 'store_card')!.id
    const paid = await send(
      'post',
      '/tickets',
      {
        clientId: randomUUID(),
        items: [{ productId: RICE, quantity: 1 }],
        payments: [{ methodId: cardMethod, amountCents: 75_000, cardToken: card.token }],
      },
      owner,
      second,
    )
    expect(paid.status).toBe(201)
    const { rows } = await pool.query('SELECT kind, store_id FROM store_card_movements ORDER BY id')
    expect(rows).toEqual([
      { kind: 'top_up', store_id: 1 },
      { kind: 'payment', store_id: second },
    ])
  })
})

describe('who opens which shop', () => {
  it('a person only opens the shops they work in; a stranger’s shop and nonsense are refused', async () => {
    expect((await get('/products', seller, second)).body.error.code).toBe('store_forbidden')
    expect((await get('/products', owner, (await strangerShop()).storeId)).body.error.code).toBe('store_forbidden')
    expect(
      (
        await request(app)
          .get('/products')
          .set({ Authorization: `Bearer ${owner}`, 'X-Store-Id': 'abc' })
      ).status,
    ).toBe(400)
  })

  it('a PIN opens the till of the person’s shops only, and the till stays there', async () => {
    const pin = async (storeId: number, value: string) =>
      request(app)
        .post('/auth/pin')
        .send({ device: await installTill(storeId), pin: value })
    await hire({ storeIds: [second] })
    expect((await pin(1, '4321')).status).toBe(401)
    expect((await pin(second, DEMO_SELLER_PIN)).status).toBe(401)
    const { token } = (await pin(second, '4321')).body
    expect((await get('/me', token)).body.store.id).toBe(second)
    expect((await get('/me', token, 1)).body.store.id).toBe(second) // the header cannot move a till
  })

  it('a PIN is unique in the whole business', async () => {
    expect((await hire({ pin: DEMO_SELLER_PIN, storeIds: [second] })).body.error.code).toBe('pin_taken')
  })

  it('a manager sees and hires for their own shops, and leaves the others alone', async () => {
    const boss = { role: 'manager', email: 'chef@kontwa.test', password: 'mot-de-passe', pin: null, storeIds: [second] }
    await hire(boss)
    const manager = await login('chef@kontwa.test').catch(() => '')
    const token = manager || (await request(app).post('/auth/login').send({ identifier: 'chef@kontwa.test', password: 'mot-de-passe' })).body.token
    expect((await get('/me', token)).body.store.id).toBe(second)
    expect((await get('/stores', token)).body.stores.map((s: { id: number }) => s.id)).toEqual([second])
    const names = (await get('/employees', token)).body.employees.map((e: { fullName: string }) => e.fullName)
    expect(names).toEqual(['Patronne Démo', 'Rose'])
    expect((await hire({ fullName: 'Non', storeIds: [1] }, token)).body.error.code).toBe('store_forbidden')

    // Someone who works in both: the manager may take away their own shop, never the other.
    const both = (await hire({ fullName: 'Deux', storeIds: [1, second] })).body.id
    const edit = { fullName: 'Deux', role: 'seller', email: null, phone: null, commissionRate: 0, storeIds: [] }
    expect((await send('put', `/employees/${both}`, edit, token)).status).toBe(200)
    expect((await get(`/employees/${both}`)).body.storeIds).toEqual([1])
    expect((await get(`/employees/${both}`, token)).status).toBe(404)
  })

  it('nobody is left without a shop', async () => {
    const { id } = (await hire({})).body
    const edit = { fullName: 'Rose', role: 'seller', email: null, phone: null, commissionRate: 0, storeIds: [] }
    expect((await send('put', `/employees/${id}`, edit)).body.error.code).toBe('store_required')
    expect((await get(`/employees/${id}`)).body.storeIds).toEqual([1])
  })
})
