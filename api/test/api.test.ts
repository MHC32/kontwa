import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_PASSWORD, DEMO_PHONE, seed } from '../src/db/seed.js'

const app = createApp()
let token = ''

const auth = () => ({ Authorization: `Bearer ${token}` })
// Each sale gets a fresh id, as the till app will do. Pass clientId to resend the same sale.
const sell = (body: object) => request(app).post('/tickets').set(auth()).send({ clientId: randomUUID(), ...body })
const ticketCount = async () => Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count)
const stockOf = async (id: number) => (await pool.query('SELECT stock FROM products WHERE id = $1', [id])).rows[0].stock as number

beforeEach(async () => {
  await migrate()
  await seed()
  const res = await request(app).post('/auth/login').send({ identifier: DEMO_EMAIL, password: DEMO_PASSWORD })
  token = res.body.token
})

afterAll(() => pool.end())

describe('auth', () => {
  it('logs in with email or phone', async () => {
    const res = await request(app).post('/auth/login').send({ identifier: DEMO_PHONE, password: DEMO_PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.employee.fullName).toBe('Vendeur Démo')
  })

  it('rejects a wrong password without saying which field is wrong', async () => {
    const res = await request(app).post('/auth/login').send({ identifier: DEMO_EMAIL, password: 'nope' })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('invalid_credentials')
  })

  it('protects routes', async () => {
    expect((await request(app).get('/products')).status).toBe(401)
  })
})

describe('products', () => {
  it('searches by name, case-insensitive', async () => {
    const res = await request(app).get('/products?search=riz').set(auth())
    expect(res.body.products.map((p: { name: string }) => p.name)).toEqual(['Riz 5 lb'])
  })
})

describe('tickets', () => {
  it('creates a ticket, computes change and decrements stock', async () => {
    const before = await stockOf(1) // Riz 5 lb, 750 HTG
    const res = await sell({ items: [{ productId: 1, quantity: 2 }], amountReceivedCents: 200_000 })
    expect(res.status).toBe(201)
    expect(res.body.totalCents).toBe(150_000)
    expect(res.body.changeCents).toBe(50_000)
    expect(await stockOf(1)).toBe(before - 2)
  })

  it('refuses to sell more than the stock and changes nothing', async () => {
    const before = await stockOf(6) // Lait en poudre, stock 15
    const res = await sell({ items: [{ productId: 6, quantity: 16 }], amountReceivedCents: 10_000_000 })
    expect(res.status).toBe(409)
    expect(await stockOf(6)).toBe(before)
  })

  it('refuses an insufficient amount', async () => {
    const res = await sell({ items: [{ productId: 1, quantity: 1 }], amountReceivedCents: 10_000 })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('amount_insufficient')
  })

  it('deleting a ticket puts the stock back, once', async () => {
    const created = await sell({ items: [{ productId: 3, quantity: 4 }], amountReceivedCents: 50_000 })
    const before = await stockOf(3)
    expect((await request(app).delete(`/tickets/${created.body.id}`).set(auth())).status).toBe(204)
    expect(await stockOf(3)).toBe(before + 4)
    expect((await request(app).delete(`/tickets/${created.body.id}`).set(auth())).status).toBe(404)
  })

  it('lists tickets newest first', async () => {
    for (const quantity of [1, 2]) {
      await sell({ items: [{ productId: 7, quantity }], amountReceivedCents: 15_000 })
    }
    const res = await request(app).get('/tickets').set(auth())
    expect(res.body.tickets.map((t: { totalCents: number }) => t.totalCents)).toEqual([15_000, 7_500])
  })
})

describe('sending the same sale twice', () => {
  const body = () => ({ clientId: randomUUID(), items: [{ productId: 1, quantity: 2 }], amountReceivedCents: 200_000 })

  it('records it once and answers the second time with the same ticket', async () => {
    const sale = body()
    const before = await stockOf(1)
    const first = await sell(sale)
    const second = await sell(sale)
    expect(first.status).toBe(201)
    expect(second.status).toBe(200)
    expect(second.body).toEqual(first.body)
    expect(await ticketCount()).toBe(1)
    expect(await stockOf(1)).toBe(before - 2)
  })

  it('records it once when both copies arrive at the same time', async () => {
    const sale = body()
    const before = await stockOf(1)
    const statuses = (await Promise.all([sell(sale), sell(sale), sell(sale)])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 200, 201])
    expect(await ticketCount()).toBe(1)
    expect(await stockOf(1)).toBe(before - 2)
  })

  it('refuses the same id with a different sale', async () => {
    const sale = body()
    await sell(sale)
    const res = await sell({ ...sale, items: [{ productId: 1, quantity: 3 }] })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('client_id_reused')
  })

  it('requires a valid client id', async () => {
    const { clientId: _, ...noId } = body()
    expect((await request(app).post('/tickets').set(auth()).send(noId)).status).toBe(400)
    expect((await sell({ ...noId, clientId: 'abc' })).status).toBe(400)
  })
})

describe('report', () => {
  it('counts sold and deleted tickets and applies the 5 % commission', async () => {
    const sale = { items: [{ productId: 1, quantity: 2 }], amountReceivedCents: 150_000 }
    await sell(sale)
    const deleted = await sell(sale)
    await request(app).delete(`/tickets/${deleted.body.id}`).set(auth())

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())
    const res = await request(app).get(`/reports?from=${today}&to=${today}`).set(auth())
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ soldCount: 1, deletedCount: 1, totalCents: 150_000, commissionCents: 7_500, balanceCents: 142_500 })
  })
})
