import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, DEMO_PHONE, seed } from '../src/db/seed.js'

const app = createApp()
let token = ''
let ownerToken = ''

const auth = () => ({ Authorization: `Bearer ${token}` })
// Each sale gets a fresh id, as the till app will do. Pass clientId to resend the same sale.
const sell = (body: object) =>
  request(app)
    .post('/tickets')
    .set(auth())
    .send({ clientId: randomUUID(), ...body })
let cashId = 0
let cardId = 0
const cash = (tenderedCents: number) => [{ methodId: cashId, tenderedCents }]
const ticketCount = async () => Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count)
const stockOf = async (id: number) => (await pool.query('SELECT stock::float AS stock FROM products WHERE id = $1', [id])).rows[0].stock as number

beforeEach(async () => {
  await migrate()
  await seed()
  const res = await request(app).post('/auth/login').send({ identifier: DEMO_EMAIL, password: DEMO_PASSWORD })
  token = res.body.token
  ownerToken = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
  const methods = (await pool.query<{ id: number; kind: string }>('SELECT id, kind FROM payment_methods')).rows
  cashId = methods.find((m) => m.kind === 'cash')!.id
  cardId = methods.find((m) => m.kind === 'card')!.id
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
    expect(res.body.products.map((p: { name: string }) => p.name)).toEqual(['Riz 5 lb', 'Riz en vrac'])
  })
})

describe('tickets', () => {
  it('creates a ticket, computes change and decrements stock', async () => {
    const before = await stockOf(1) // Riz 5 lb, 750 HTG
    const res = await sell({ items: [{ productId: 1, quantity: 2 }], payments: cash(200_000) })
    expect(res.status).toBe(201)
    expect(res.body.totalCents).toBe(150_000)
    expect(res.body.changeCents).toBe(50_000)
    expect(await stockOf(1)).toBe(before - 2)
  })

  it('sells beyond the stock with a warning: the goods are in the customer’s hands', async () => {
    const res = await sell({ items: [{ productId: 6, quantity: 16 }], payments: cash(10_000_000) }) // Lait en poudre, stock 15
    expect(res.status).toBe(201)
    expect(res.body.warnings).toEqual([{ productId: 6, name: 'Lait en poudre 400 g', available: 15 }])
    expect(await stockOf(6)).toBe(-1)
  })

  it('no warning when the stock is enough', async () => {
    const res = await sell({ items: [{ productId: 6, quantity: 15 }], payments: cash(10_000_000) })
    expect(res.body.warnings).toBeUndefined()
    expect(await stockOf(6)).toBe(0)
  })

  it('an item without stock tracking never moves its stock, nor warns', async () => {
    await pool.query('UPDATE products SET track_stock = false, stock = 0 WHERE id = 7')
    const res = await sell({ items: [{ productId: 7, quantity: 3 }], payments: cash(30_000) })
    expect(res.status).toBe(201)
    expect(res.body.warnings).toBeUndefined()
    expect(await stockOf(7)).toBe(0)
    await request(app)
      .post(`/tickets/${res.body.id}/cancel`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ reason: 'Test' })
    expect(await stockOf(7)).toBe(0)
  })

  it('shows the stock tracking of each product', async () => {
    const res = await request(app).get('/products?search=riz').set(auth())
    expect(res.body.products[0]).toMatchObject({ name: 'Riz 5 lb', trackStock: true })
  })

  it('refuses an insufficient amount', async () => {
    const res = await sell({ items: [{ productId: 1, quantity: 1 }], payments: cash(10_000) })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('amount_insufficient')
  })

  it('lists tickets newest first', async () => {
    for (const quantity of [1, 2]) {
      await sell({ items: [{ productId: 7, quantity }], payments: cash(15_000) })
    }
    const res = await request(app).get('/tickets').set(auth())
    expect(res.body.tickets.map((t: { totalCents: number }) => t.totalCents)).toEqual([15_000, 7_500])
  })
})

describe('cancelling a sale', () => {
  const cancel = (id: number, as: string, body: object = { reason: 'Erreur de saisie' }) =>
    request(app)
      .post(`/tickets/${id}/cancel`)
      .set({ Authorization: `Bearer ${as}` })
      .send(body)
  const sale = async () => (await sell({ items: [{ productId: 3, quantity: 4 }], payments: cash(50_000) })).body.id as number

  it('a seller cannot cancel, not even their own sale', async () => {
    const res = await cancel(await sale(), token)
    expect(res.status).toBe(403)
  })

  it('the owner cancels: stock back, who, when and why recorded', async () => {
    const id = await sale()
    const before = await stockOf(3)
    const res = await cancel(id, ownerToken)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id, status: 'cancelled', cancelReason: 'Erreur de saisie' })
    expect(await stockOf(3)).toBe(before + 4)
    const row = (
      await pool.query(
        `SELECT t.cancelled_at IS NOT NULL AS dated, e.role FROM tickets t JOIN employees e ON e.id = t.cancelled_by WHERE t.id = $1`,
        [id],
      )
    ).rows[0]
    expect(row).toEqual({ dated: true, role: 'owner' })
  })

  it('cancels once only, and the stock comes back once', async () => {
    const id = await sale()
    await cancel(id, ownerToken)
    const after = await stockOf(3)
    const again = await cancel(id, ownerToken)
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('already_cancelled')
    expect(await stockOf(3)).toBe(after)
  })

  it('requires a reason', async () => {
    expect((await cancel(await sale(), ownerToken, {})).status).toBe(400)
    expect((await cancel(await sale(), ownerToken, { reason: '  ' })).status).toBe(400)
  })

  it('cannot reach another store ticket', async () => {
    const id = await sale()
    await pool.query(`INSERT INTO stores (name) VALUES ('Autre')`)
    await pool.query(`UPDATE tickets SET store_id = (SELECT max(id) FROM stores) WHERE id = $1`, [id])
    expect((await cancel(id, ownerToken)).status).toBe(404)
  })

  it('a ticket can no longer be deleted', async () => {
    const id = await sale()
    expect((await request(app).delete(`/tickets/${id}`).set(auth())).status).toBe(404)
    expect(await ticketCount()).toBe(1)
  })
})

describe('payments', () => {
  // 1 237,50 HTG: a total that needs cash rounding (5 HTG step in the demo store).
  const oddProduct = async () =>
    (
      await pool.query<{ id: number }>(
        `INSERT INTO products (store_id, name, price_cents, stock) SELECT id, 'Article test', 123750, 10 FROM stores RETURNING id`,
      )
    ).rows[0]!.id

  it('lists the payment methods for the till', async () => {
    const res = await request(app).get('/payment-methods').set(auth())
    expect(res.body.paymentMethods.map((m: { kind: string }) => m.kind)).toEqual(['cash', 'card', 'mobile', 'store_card'])
  })

  it('splits a ticket between card and cash, change only on cash', async () => {
    const res = await sell({ items: [{ productId: 1, quantity: 2 }], payments: [{ methodId: cardId, amountCents: 100_000 }, ...cash(60_000)] })
    expect(res.status).toBe(201)
    expect(res.body.changeCents).toBe(10_000)
    expect(res.body.payments).toMatchObject([
      { kind: 'card', amountCents: 100_000, tenderedCents: null, changeCents: 0, status: 'accepted' },
      { kind: 'cash', amountCents: 50_000, tenderedCents: 60_000, changeCents: 10_000 },
    ])
  })

  it('rounds the cash due to 5 HTG and records the difference', async () => {
    const res = await sell({ items: [{ productId: await oddProduct(), quantity: 1 }], payments: cash(130_000) })
    expect(res.body).toMatchObject({ totalCents: 123_750, roundingCents: 250, changeCents: 6_000 })
    expect(res.body.payments[0].amountCents).toBe(124_000)
  })

  it('rounds only the cash part of a mixed payment', async () => {
    const res = await sell({
      items: [{ productId: await oddProduct(), quantity: 1 }],
      payments: [{ methodId: cardId, amountCents: 100_000 }, ...cash(24_000)],
    })
    expect(res.body).toMatchObject({ roundingCents: 250, changeCents: 0 })
  })

  it('never rounds a card payment', async () => {
    const res = await sell({ items: [{ productId: await oddProduct(), quantity: 1 }], payments: [{ methodId: cardId, amountCents: 123_750 }] })
    expect(res.status).toBe(201)
    expect(res.body.roundingCents).toBe(0)
  })

  it('refuses card payments above the total', async () => {
    const res = await sell({ items: [{ productId: 1, quantity: 1 }], payments: [{ methodId: cardId, amountCents: 80_000 }] })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('overpaid')
  })

  it('refuses two cash payments, cash sent as an amount, and an unknown method', async () => {
    const items = [{ productId: 1, quantity: 1 }]
    expect((await sell({ items, payments: [...cash(50_000), ...cash(50_000)] })).status).toBe(400)
    expect((await sell({ items, payments: [{ methodId: cashId, amountCents: 75_000 }] })).status).toBe(400)
    expect((await sell({ items, payments: [{ methodId: 9999, amountCents: 75_000 }] })).status).toBe(404)
    expect(await ticketCount()).toBe(0)
  })
})

describe('sending the same sale twice', () => {
  const body = () => ({ clientId: randomUUID(), items: [{ productId: 1, quantity: 2 }], payments: cash(200_000) })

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
  it('counts cancelled tickets apart and applies the 5 % commission to sales only', async () => {
    const sale = { items: [{ productId: 1, quantity: 2 }], payments: cash(150_000) }
    await sell(sale)
    const cancelled = await sell(sale)
    await request(app)
      .post(`/tickets/${cancelled.body.id}/cancel`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ reason: 'Test' })

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())
    const res = await request(app).get(`/reports?from=${today}&to=${today}`).set(auth())
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ soldCount: 1, cancelledCount: 1, totalCents: 150_000, commissionCents: 7_500, balanceCents: 142_500 })
  })
})
