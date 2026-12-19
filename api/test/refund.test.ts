import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const stockOf = async (id: number) =>
  (await pool.query('SELECT stock::float AS stock FROM store_products WHERE product_id = $1', [id])).rows[0].stock as number

// Riz (750 HTG) x2 + Huile (450 HTG) x1 = 1 950 HTG, sold by the seller.
const sale = async () =>
  (
    await request(app)
      .post('/tickets')
      .set(as(seller))
      .send({
        clientId: randomUUID(),
        items: [
          { productId: 1, quantity: 2 },
          { productId: 2, quantity: 1 },
        ],
        payments: [{ methodId: cashId, tenderedCents: 200_000 }],
      })
  ).body.id as number
const refund = (id: number, items: Array<{ productId: number; quantity: number }>, token = owner, extra: object = {}) =>
  request(app)
    .post(`/tickets/${id}/refund`)
    .set(as(token))
    .send({ clientId: randomUUID(), items, ...extra })

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  cashId = (await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0]!.id
})

afterAll(() => pool.end())

describe('refund', () => {
  it('refunds part of a sale: new linked ticket, stock back, cash paid out', async () => {
    const id = await sale()
    const before = await stockOf(1)
    const res = await refund(id, [{ productId: 1, quantity: 1 }])
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ kind: 'refund', refundOf: id, totalCents: 75_000 })
    expect(res.body.payments).toMatchObject([{ kind: 'cash', amountCents: 75_000 }])
    expect(await stockOf(1)).toBe(before + 1)
  })

  it('refunds the rest later, but never more than was sold', async () => {
    const id = await sale()
    expect((await refund(id, [{ productId: 1, quantity: 1 }])).status).toBe(201)
    expect(
      (
        await refund(id, [
          { productId: 1, quantity: 1 },
          { productId: 2, quantity: 1 },
        ])
      ).status,
    ).toBe(201)
    const tooMany = await refund(id, [{ productId: 1, quantity: 1 }])
    expect(tooMany.status).toBe(422)
    expect(tooMany.body.error.code).toBe('refund_exceeds_sale')
  })

  it('refuses a product that was not in the sale', async () => {
    const res = await refund(await sale(), [{ productId: 5, quantity: 1 }])
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('refund_exceeds_sale')
  })

  it('pays back the price of the day of the sale, not today’s', async () => {
    const id = await sale()
    await pool.query('UPDATE products SET price_cents = 99_900 WHERE id = 1')
    expect((await refund(id, [{ productId: 1, quantity: 1 }])).body.totalCents).toBe(75_000)
  })

  it('an item without stock tracking is refunded without touching its stock', async () => {
    const id = await sale()
    await pool.query('UPDATE products SET track_stock = false WHERE id = 1')
    const before = await stockOf(1)
    expect((await refund(id, [{ productId: 1, quantity: 1 }])).status).toBe(201)
    expect(await stockOf(1)).toBe(before)
  })

  it('a seller cannot refund', async () => {
    expect((await refund(await sale(), [{ productId: 1, quantity: 1 }], seller)).status).toBe(403)
  })

  it('cannot refund a cancelled sale, nor a refund', async () => {
    const id = await sale()
    const refunded = (await refund(id, [{ productId: 1, quantity: 1 }])).body.id
    expect((await refund(refunded, [{ productId: 1, quantity: 1 }])).body.error.code).toBe('not_refundable')
    const other = await sale()
    await request(app).post(`/tickets/${other}/cancel`).set(as(owner)).send({ reason: 'Erreur' })
    expect((await refund(other, [{ productId: 1, quantity: 1 }])).status).toBe(409)
  })

  it('a sale with a refund can no longer be cancelled, nor the refund itself', async () => {
    const id = await sale()
    const refunded = (await refund(id, [{ productId: 1, quantity: 1 }])).body.id
    const cancelSale = await request(app).post(`/tickets/${id}/cancel`).set(as(owner)).send({ reason: 'x' })
    expect(cancelSale.status).toBe(409)
    expect(cancelSale.body.error.code).toBe('has_refunds')
    expect((await request(app).post(`/tickets/${refunded}/cancel`).set(as(owner)).send({ reason: 'x' })).status).toBe(409)
  })

  it('refuses to pay back with mobile money (no payout in V1)', async () => {
    const mobileId = (await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'mobile'`)).rows[0]!.id
    const res = await refund(await sale(), [{ productId: 1, quantity: 1 }], owner, { methodId: mobileId })
    expect(res.status).toBe(422)
  })

  it('resending the same refund pays out once', async () => {
    const id = await sale()
    const body = { clientId: randomUUID(), items: [{ productId: 1, quantity: 1 }] }
    const first = await request(app).post(`/tickets/${id}/refund`).set(as(owner)).send(body)
    const again = await request(app).post(`/tickets/${id}/refund`).set(as(owner)).send(body)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
    expect(Number((await pool.query(`SELECT count(*) FROM tickets WHERE kind = 'refund'`)).rows[0].count)).toBe(1)
  })

  it('the seller report subtracts refunds of their sales from the total and the commission', async () => {
    await refund(await sale(), [{ productId: 1, quantity: 1 }])
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())
    const res = await request(app).get(`/reports?from=${today}&to=${today}`).set(as(seller))
    // 1 950 sold − 750 refunded = 1 200 HTG net, 5 % = 60 HTG.
    expect(res.body).toMatchObject({ soldCount: 1, refundCount: 1, refundedCents: 75_000, totalCents: 120_000, commissionCents: 6_000 })
  })
})
