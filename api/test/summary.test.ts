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
let cardId = 0
let today = ''
let yesterday = ''
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string

// Riz (750 HTG, cost 600) x2 + Huile (450 HTG, cost 350) x1 = 1 950 HTG sold, 1 550 HTG cost.
const sale = async (payments: object[] = [{ methodId: cashId, tenderedCents: 200_000 }]) => {
  const res = await request(app)
    .post('/tickets')
    .set(as(seller))
    .send({
      clientId: randomUUID(),
      items: [
        { productId: 1, quantity: 2 },
        { productId: 2, quantity: 1 },
      ],
      payments,
    })
  expect(res.status).toBe(201)
  return res.body.id as number
}
const summary = (from = today, to = today, token = owner) => request(app).get('/reports/summary').query({ from, to }).set(as(token))
/** Moves a ticket back in time, as if it had been made on that day at noon in Haiti. */
const backdate = (id: number, day: string) =>
  pool.query(`UPDATE tickets SET created_at = ($2::date + time '12:00') AT TIME ZONE 'America/Port-au-Prince' WHERE id = $1`, [id, day])

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  const methods = (await pool.query<{ id: number; kind: string }>('SELECT id, kind FROM payment_methods')).rows
  cashId = methods.find((m) => m.kind === 'cash')!.id
  cardId = methods.find((m) => m.kind === 'card')!.id
  const days = await pool.query<{ today: string; yesterday: string }>(
    `SELECT to_char(d, 'YYYY-MM-DD') AS today, to_char(d - 1, 'YYYY-MM-DD') AS yesterday
     FROM (SELECT (now() AT TIME ZONE 'America/Port-au-Prince')::date AS d) x`,
  )
  ;({ today, yesterday } = days.rows[0]!)
})

afterAll(() => pool.end())

describe('store summary', () => {
  it('is for managers and owners only', async () => {
    expect((await summary(today, today, seller)).status).toBe(403)
  })

  it('adds up sales, refunds, cost and profit; a cancelled sale counts for nothing', async () => {
    const id = await sale()
    await request(app)
      .post(`/tickets/${id}/refund`)
      .set(as(owner))
      .send({ clientId: randomUUID(), items: [{ productId: 1, quantity: 1 }] })
    const cancelled = await sale()
    await request(app).post(`/tickets/${cancelled}/cancel`).set(as(owner)).send({ reason: 'erreur de saisie' })

    const res = await summary()
    expect(res.status).toBe(200)
    expect(res.body.current).toEqual({
      from: today,
      to: today,
      grossCents: 195_000,
      refundedCents: 75_000,
      netCents: 120_000,
      costCents: 95_000, // 1 550 HTG sold at cost, minus the refunded Riz (600 HTG)
      profitCents: 25_000,
      uncostedCents: 0,
      taxCents: 0,
      saleCount: 1,
      refundCount: 1,
      cancelledCount: 1,
      averageSaleCents: 195_000,
    })
  })

  it('keeps sales of items without a known cost out of the profit, and says how much', async () => {
    await pool.query('UPDATE products SET cost_cents = NULL WHERE id = 2')
    await sale()
    const { current } = (await summary()).body
    expect(current).toMatchObject({ netCents: 195_000, costCents: 120_000, profitCents: 30_000, uncostedCents: 45_000 })
  })

  it('compares with the previous period of the same length', async () => {
    await backdate(await sale(), yesterday)
    await sale()
    await sale()
    const res = await summary()
    expect(res.body.previous).toMatchObject({ from: yesterday, to: yesterday, netCents: 195_000, saleCount: 1 })
    expect(res.body.current.netCents).toBe(390_000)
  })

  it('splits the money by payment method, refunds paid out deducted', async () => {
    const id = await sale()
    await request(app)
      .post(`/tickets/${id}/refund`)
      .set(as(owner))
      .send({ clientId: randomUUID(), items: [{ productId: 2, quantity: 1 }] })
    await sale([{ methodId: cardId, amountCents: 195_000 }])
    const { payments } = (await summary()).body
    expect(payments).toEqual([
      { methodId: cardId, name: 'Carte', kind: 'card', amountCents: 195_000, count: 1 },
      { methodId: cashId, name: 'Espèces', kind: 'cash', amountCents: 150_000, count: 1 },
    ])
  })

  it('gives one point per hour for a single day, one per day otherwise, zeros included', async () => {
    await sale()
    const day = (await summary()).body.series
    expect(day.granularity).toBe('hour')
    expect(day.points).toHaveLength(24)
    expect(day.points.reduce((sum: number, p: { netCents: number }) => sum + p.netCents, 0)).toBe(195_000)

    await backdate(await sale(), yesterday)
    const twoDays = (await summary(yesterday, today)).body.series
    expect(twoDays).toEqual({
      granularity: 'day',
      points: [
        { label: yesterday, netCents: 195_000 },
        { label: today, netCents: 195_000 },
      ],
    })
  })

  it('ranks the best sellers by net sales', async () => {
    await sale()
    const { topProducts } = (await summary()).body
    expect(topProducts).toEqual([
      { productId: 1, name: 'Riz 5 lb', quantity: 2, netCents: 150_000, photoId: expect.any(String) },
      { productId: 2, name: 'Huile 1 L', quantity: 1, netCents: 45_000, photoId: expect.any(String) },
    ])
  })

  it('lists tracked items at or below their alert level, never untracked ones', async () => {
    await pool.query('UPDATE store_products SET stock = 3, low_stock_at = 5 WHERE product_id = 2')
    await pool.query(`UPDATE store_products SET stock = -1 WHERE product_id = (SELECT id FROM products WHERE name = 'Recharge téléphone')`)
    const alerts = (await summary()).body.stockAlerts as Array<{ name: string }>
    expect(alerts).toContainEqual({
      productId: 2,
      storeId: 1,
      storeName: expect.any(String),
      name: 'Huile 1 L',
      stock: 3,
      lowStockAt: 5,
      photoId: expect.any(String),
    })
    expect(alerts.map((a) => a.name)).not.toContain('Recharge téléphone')
  })

  it('refuses a reversed or too long range', async () => {
    expect((await summary(today, yesterday)).status).toBe(400)
    expect((await summary('2020-01-01', '2026-12-31')).status).toBe(400)
  })
})
