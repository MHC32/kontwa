import request from 'supertest'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_OWNER_PIN, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const post = (path: string, body: object, token?: string) =>
  request(app)
    .post(path)
    .set(token ? as(token) : {})
    .send(body)
const signIn = (identifier: string, password: string = DEMO_PASSWORD) => post('/auth/login', { identifier, password })
const SHOP = { storeName: 'Chez Rose', fullName: 'Rose Essai', email: 'Rose@Kontwa.test', password: 'un-mot-de-passe' }
let owner = ''

beforeEach(async () => {
  await migrate()
  await seed()
  owner = (await signIn(DEMO_OWNER_EMAIL)).body.token
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => pool.end())

it('opens a shop of its own, ready to sell, and signs its owner in', async () => {
  const { status, body, headers } = await post('/auth/signup', SHOP)
  expect(status).toBe(201)
  expect(body.employee).toMatchObject({ fullName: 'Rose Essai', role: 'owner' })
  const cookie = headers['set-cookie']![0]!.split(';')[0]!
  const call = (method: 'get' | 'post', path: string, send?: object) =>
    request(app)[method](path).set({ Cookie: cookie, Origin: config.allowedOrigins[0]! }).send(send)
  expect((await call('get', '/me')).body).toMatchObject({ email: 'rose@kontwa.test', store: { name: 'Chez Rose' }, stores: [{ name: 'Chez Rose' }] })
  expect((await call('get', '/store/products')).body.products).toEqual([]) // nothing of the demo shop
  const methods = (await call('get', '/payment-methods')).body.paymentMethods
  // MonCash shows on the simulator here (tests); in production, once the owner connects their account.
  expect(methods.map((m: { kind: string }) => m.kind)).toEqual(['cash', 'card', 'store_card', 'mobile'])

  const item = { name: 'Savon', categoryId: null, priceCents: 5_000, costCents: null, soldBy: 'unit', sku: null, barcode: null }
  const { body: soap } = await call('post', '/store/products', { ...item, trackStock: true, lowStockAt: null, stock: 3 })
  const sale = await call('post', '/tickets', {
    clientId: crypto.randomUUID(),
    items: [{ productId: soap.id, quantity: 1 }],
    payments: [{ methodId: methods[0].id, tenderedCents: 5_000 }],
  })
  expect(sale.status).toBe(201)
})

it('refuses a second account for an address, whatever its case, and leaves no empty shop behind', async () => {
  await post('/auth/signup', SHOP)
  expect((await post('/auth/signup', { ...SHOP, email: 'rose@kontwa.TEST' })).body.error.code).toBe('email_taken')
  expect((await pool.query('SELECT 1 FROM stores')).rowCount).toBe(2)
  for (const wrong of [{ password: 'court' }, { email: 'rose' }, { storeName: ' ' }])
    expect((await post('/auth/signup', { ...SHOP, ...wrong })).status).toBe(400)
  for (let i = 0; i < 3; i++) await post('/auth/signup', { ...SHOP, email: `rose${i}@kontwa.test` })
  expect((await post('/auth/signup', { ...SHOP, email: 'rose9@kontwa.test' })).status).toBe(429)
})

it('sends a link that changes the password once, and signs every browser out', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const linkToken = () => /#(\S+)/.exec(String(log.mock.calls.at(-1)?.[0]))![1]!
  await post('/auth/session', { identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })
  expect((await post('/auth/password/forgot', { identifier: 'personne@kontwa.test' })).status).toBe(204)
  expect(log).not.toHaveBeenCalled()
  expect((await post('/auth/password/forgot', { identifier: DEMO_OWNER_EMAIL })).status).toBe(204)
  const first = linkToken()
  await post('/auth/password/forgot', { identifier: '00000001' }) // her phone: the last link replaces the first
  const token = linkToken()
  expect((await post('/auth/password/reset', { token: first, password: 'tout-nouveau' })).body.error.code).toBe('link_expired')
  expect((await post('/auth/password/reset', { token, password: 'court' })).status).toBe(400)
  expect((await post('/auth/password/reset', { token, password: 'tout-nouveau' })).status).toBe(204)
  expect((await post('/auth/password/reset', { token, password: 'encore-un-autre' })).status).toBe(410)
  expect((await pool.query('SELECT 1 FROM sessions')).rowCount).toBe(0)
  expect((await signIn(DEMO_OWNER_EMAIL)).status).toBe(401)
  expect((await signIn(DEMO_OWNER_EMAIL, 'tout-nouveau')).status).toBe(200)
})

it('refuses a link older than an hour', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  await post('/auth/password/forgot', { identifier: DEMO_OWNER_EMAIL })
  await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 second'`)
  const token = /#(\S+)/.exec(String(log.mock.calls[0]?.[0]))![1]!
  expect((await post('/auth/password/reset', { token, password: 'tout-nouveau' })).status).toBe(410)
})

it('stops someone guessing a password, without locking the other accounts', async () => {
  for (let i = 0; i < 5; i++) expect((await signIn(DEMO_EMAIL, 'faux')).status).toBe(401)
  expect((await signIn(DEMO_EMAIL)).status).toBe(429) // even the right one, for five minutes
  expect((await signIn(DEMO_OWNER_EMAIL)).status).toBe(200)
})

it('installs a till, and shuts it out at once when it is blocked', async () => {
  const { status, body: till } = await post('/devices', { storeId: 1, name: 'Comptoir' }, owner)
  expect(status).toBe(201)
  const enter = (pin: string) => post('/auth/pin', { device: till.token, pin })
  const { token: seller } = (await enter(DEMO_SELLER_PIN)).body
  const sees = async () => (await request(app).get('/products').set(as(seller))).status
  expect(await sees()).toBe(200)

  const list = async () => (await request(app).get('/devices').set(as(owner))).body.devices
  expect(await list()).toMatchObject([
    { id: till.id, name: 'Comptoir', blocked: false, installedBy: 'Patronne Démo', lastSeenAt: expect.any(String) },
  ])
  expect(JSON.stringify(await list())).not.toContain(till.token)

  const change = (change: object, id = till.id, token = owner) => request(app).put(`/devices/${id}`).set(as(token)).send(change)
  expect((await change({ name: 'Volé', blocked: true })).status).toBe(204)
  expect(await sees()).toBe(401) // in the middle of the shift
  expect((await enter(DEMO_OWNER_PIN)).body.error.code).toBe('device_blocked')
  await change({ name: 'Retrouvé', blocked: false })
  expect(await sees()).toBe(200)

  expect((await post('/devices', { storeId: 1, name: 'X' }, seller)).status).toBe(403)
  expect((await change({ name: 'X', blocked: true }, till.id, seller)).status).toBe(403)
  const other = await strangerShop()
  expect((await post('/devices', { storeId: other.storeId, name: 'X' }, owner)).body.error.code).toBe('store_forbidden')
  expect((await change({ name: 'X', blocked: true }, 9_999)).status).toBe(404)
})

it('gives a discount only in the shops chosen for it', async () => {
  const { body: second } = await post('/stores', { name: 'Jacmel', address: '' }, owner)
  const { body: discount } = await post('/discounts', { name: 'Jacmel seul', kind: 'percent', value: 1_000, storeIds: [second.id] }, owner)
  const atTill = async (storeId: number) =>
    (
      await request(app)
        .get('/discounts')
        .set({ ...as(owner), 'X-Store-Id': String(storeId) })
    ).body.discounts
  expect(await atTill(1)).toEqual([])
  expect(await atTill(second.id)).toMatchObject([{ name: 'Jacmel seul' }])
  expect((await request(app).get('/store/discounts').set(as(owner))).body.discounts).toMatchObject([{ storeIds: [second.id] }])
  const sale = { items: [{ productId: 1, quantity: 1 }], payments: [{ methodId: 1, tenderedCents: 100_000 }], discountIds: [discount.id] }
  expect((await post('/tickets', { ...sale, clientId: crypto.randomUUID() }, owner)).body.error.code).toBe('discount_not_found')
  await request(app)
    .put(`/discounts/${discount.id}`)
    .set(as(owner))
    .send({ name: 'Partout', kind: 'percent', value: 1_000, storeIds: [1, second.id] })
  expect((await post('/tickets', { ...sale, clientId: crypto.randomUUID() }, owner)).status).toBe(201)
})
