import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
const RICE = 1 // 40 on the shelf in the first shop
let owner = ''
let seller = ''

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const as = (token: string) => ({ Authorization: `Bearer ${token}`, 'X-Store-Id': '1' })
const get = async (path: string, token = owner) => (await request(app).get(path).set(as(token))).body
const post = (path: string, body: object = {}, token = owner) => request(app).post(path).set(as(token)).send(body)
const texts = async (token = owner) => (await get('/notifications', token)).notifications.map((n: { text: string }) => n.text)
const unread = async (token = owner) => (await get('/notifications/count', token)).unread as number

const sell = async (quantity: number) => {
  const cash = (await get('/payment-methods')).paymentMethods.find((m: { kind: string }) => m.kind === 'cash').id
  const res = await post('/tickets', {
    clientId: randomUUID(),
    items: [{ productId: RICE, quantity }],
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
  await pool.query('UPDATE store_products SET low_stock_at = 38 WHERE store_id = 1 AND product_id = $1', [RICE])
})

afterAll(() => pool.end())

it('says an item is running low once, when the line is crossed, and again after a restock', async () => {
  await sell(1) // 39: still above
  const crossed = await sell(1) // 38: crossed
  await sell(1) // 37: already low, nothing new
  expect((await texts()).filter((t: string) => t.includes('en stock'))).toHaveLength(1)

  // Given back, the rice is above the line again; the next sale crosses it a second time.
  const back = await post(`/tickets/${crossed}/refund`, { clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
  expect(back.status).toBe(201)
  await pool.query('UPDATE store_products SET low_stock_at = 37 WHERE store_id = 1 AND product_id = $1', [RICE])
  await sell(2) // 38 → 36: crosses 37
  const low = (await texts()).filter((t: string) => t.includes('en stock'))
  expect(low).toHaveLength(2)
  expect(low[0]).toMatch(/^Riz .* : plus que 36 en stock$/)
})

it('a seller sees the shelf, not the tills nor the refunds; reading is per person', async () => {
  await post('/devices', { storeId: 1, name: 'Caisse du fond' })
  const id = await sell(2) // 40 → 38: low
  await post(`/tickets/${id}/refund`, { clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })

  expect(await texts()).toEqual([
    expect.stringMatching(/^Remboursement de .*HTG/),
    expect.stringMatching(/en stock$/),
    'Nouvelle caisse installée : Caisse du fond',
  ])
  expect(await texts(seller)).toEqual([expect.stringMatching(/en stock$/)])
  expect(await unread()).toBe(3)

  expect((await post('/notifications/seen')).status).toBe(204)
  expect(await unread()).toBe(0)
  expect(await unread(seller)).toBe(1) // the owner's reading is not the seller's
})
