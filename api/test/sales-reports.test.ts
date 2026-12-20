import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750, cost 600
const OIL = 2 // 450, cost 350
let owner = ''
let seller = ''
let second = 0
let today = ''

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post', path: string, token = owner, store = 1) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}`, 'X-Store-Id': String(store) })
const sell = async (items: Array<{ productId: number; quantity: number }>, token = seller, store = 1) => {
  const methods = (await call('get', '/payment-methods', token, store)).body.paymentMethods
  const res = await call('post', '/tickets', token, store).send({
    clientId: randomUUID(),
    items,
    payments: [{ methodId: methods.find((m: { kind: string }) => m.kind === 'cash').id, tenderedCents: 9_000_000 }],
  })
  expect(res.status).toBe(201)
  return res.body.id as number
}
const report = async (query: object, token = owner) => {
  const res = await call('get', '/reports/sales', token).query({ from: today, to: today, ...query })
  expect(res.status).toBe(200)
  return res.body
}

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  second = (await call('post', '/stores').send({ name: 'Solèy Jacmel', address: '' })).body.id
  today = (await pool.query(`SELECT to_char(now() AT TIME ZONE 'America/Port-au-Prince', 'YYYY-MM-DD') AS d`)).rows[0].d
  // Seller: 2 rice + 1 oil, one rice brought back to the owner. Owner: 1 oil here, 1 rice in the other shop, 1 cancelled.
  const first = await sell([
    { productId: RICE, quantity: 2 },
    { productId: OIL, quantity: 1 },
  ])
  await call('post', `/tickets/${first}/refund`).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
  await sell([{ productId: OIL, quantity: 1 }], owner)
  await sell([{ productId: RICE, quantity: 1 }], owner, second)
  const wrong = await sell([{ productId: RICE, quantity: 9 }], owner)
  await call('post', `/tickets/${wrong}/cancel`).send({ reason: 'Erreur' })
})
afterAll(() => pool.end())

it('cuts the same sales by item, with the refund taken away and the profit', async () => {
  const { total, rows } = await report({ by: 'item' })
  expect(rows).toMatchObject([
    { key: OIL, quantity: 2, saleCount: 2, netCents: 90_000, costCents: 70_000, profitCents: 20_000 },
    { key: RICE, quantity: 1, saleCount: 1, netCents: 75_000, costCents: 60_000, profitCents: 15_000 },
  ])
  expect(total).toMatchObject({ saleCount: 2, netCents: 165_000, profitCents: 35_000, uncostedCents: 0 })
})

it('gives the same total whichever way it is cut, for one shop or all of them', async () => {
  for (const by of ['item', 'category', 'employee', 'customer', 'store', 'day', 'hour', 'payment']) {
    for (const [store, expected] of [
      [undefined, 165_000],
      [second, 75_000],
      ['all', 240_000],
    ] as const) {
      const { total, rows } = await report({ by, ...(store && { store }) })
      expect(total.netCents, `${by} ${store}`).toBe(expected)
      expect(
        rows.reduce((sum: number, r: { netCents: number }) => sum + r.netCents, 0),
        `${by} ${store}`,
      ).toBe(expected)
    }
  }
})

it('charges a refund to the person who sold, and computes the commission as their own report does', async () => {
  const { rows } = await report({ by: 'employee' })
  const mine = rows.find((r: { name: string }) => r.name === 'Vendeur Démo')
  expect(mine).toMatchObject({ saleCount: 1, netCents: 120_000 })
  const own = (await call('get', '/reports', seller).query({ from: today, to: today })).body
  expect([mine.netCents, mine.commissionCents]).toEqual([own.totalCents, own.commissionCents])
  expect((await report({ by: 'item', employeeId: mine.key })).total.netCents).toBe(120_000)
})

it('says how much of the sales has no known cost', async () => {
  await pool.query('UPDATE products SET cost_cents = NULL WHERE id = $1', [OIL])
  await sell([{ productId: OIL, quantity: 1 }])
  const { total } = await report({ by: 'item' })
  expect(total).toMatchObject({ netCents: 210_000, uncostedCents: 45_000, profitCents: 35_000 })
})

it('opens only the shops the person works in', async () => {
  const other = await strangerShop()
  expect((await call('get', '/reports/sales', seller).query({ by: 'item', from: today, to: today })).status).toBe(403)
  expect((await call('get', '/reports/sales').query({ by: 'item', from: today, to: today, store: other.storeId })).status).toBe(403)
  await pool.query(`UPDATE employees SET role = 'manager' WHERE email = $1`, [DEMO_EMAIL])
  const manager = await login(DEMO_EMAIL)
  expect((await report({ by: 'store', store: 'all' }, manager)).rows).toHaveLength(1)
  expect((await call('get', '/reports/sales', manager).query({ by: 'item', from: today, to: today, store: second })).status).toBe(403)
})

it('exports what the screen shows', async () => {
  const res = await call('get', '/reports/sales.csv').query({ by: 'employee', from: today, to: today })
  expect(res.headers['content-disposition']).toContain(`ventes-par-vendeur-${today}-${today}.csv`)
  const [header, first] = res.text.replace('\uFEFF', '').split('\r\n')
  expect(header).toBe('Vendeur;Ventes;Total net HTG;Coût HTG;Bénéfice HTG;Ventes sans coût connu HTG;Commission HTG')
  expect(first).toMatch(/^Vendeur Démo;1;1200,00;950,00;250,00;0,00;/)
  expect((await call('get', '/reports/sales.csv').query({ by: 'category', from: today, to: today })).headers['content-disposition']).toContain(
    'ventes-par-categorie-',
  )
})

it('keeps the sales of some hours, even over midnight', async () => {
  const at = (hour: number) =>
    pool.query(`UPDATE tickets SET created_at = ($1::date + make_interval(hours => $2, mins => 30)) AT TIME ZONE 'America/Port-au-Prince'`, [
      today,
      hour,
    ])
  const during = async (fromHour: number, toHour: number) => (await report({ by: 'item', fromHour, toHour })).total.netCents
  await at(11)
  expect([await during(11, 12), await during(12, 24), await during(22, 2), await during(8, 11)]).toEqual([165_000, 0, 0, 0])
  await at(1)
  expect([await during(22, 2), await during(2, 22)]).toEqual([165_000, 0])
  expect((await call('get', '/reports/sales').query({ by: 'item', from: today, to: today, fromHour: 8 })).status).toBe(400)
})

it('tells the discounts given, the taxes collected and the extras sold, refunds taken away', async () => {
  const post = async (path: string, body: object) => (await call('post', path).send(body)).body
  await post('/taxes', { name: 'TCA', rate: 1000, included: false, byDefault: true, storeIds: [1], everyItem: true })
  const discount = await post('/discounts', { name: 'Ami', kind: 'percent', value: 1_000 })
  const extras = await post('/modifiers', {
    name: 'Cuisson',
    required: false,
    multiple: true,
    options: [{ name: 'Épicé', priceCents: 5_000 }],
  })
  await pool.query('INSERT INTO product_modifiers (product_id, group_id) VALUES ($1, $2)', [OIL, extras.id])
  const { rows: options } = await pool.query('SELECT id FROM modifier_options')
  // 2 × (450 + 50) = 1 000, minus 10 % = 900, plus 10 % of tax = 990.
  const sale = await post('/tickets', {
    clientId: randomUUID(),
    items: [{ productId: OIL, quantity: 2, optionIds: [options[0].id] }],
    discountIds: [discount.id],
    payments: [{ methodId: 1, tenderedCents: 200_000 }],
  })
  expect(sale.totalCents).toBe(99_000)
  const all = async () => ({
    discount: (await report({ by: 'discount' })).rows,
    tax: (await report({ by: 'tax' })).rows,
    option: (await report({ by: 'option' })).rows,
  })
  expect(await all()).toEqual({
    discount: [{ key: 'Ami', name: 'Ami', saleCount: 1, netCents: 10_000 }],
    tax: [{ key: 'TCA:1000', name: 'TCA 10 %', saleCount: 1, netCents: 9_000, baseCents: 90_000 }],
    option: [{ key: 'Cuisson:Épicé', name: 'Épicé (Cuisson)', saleCount: 1, quantity: 2, netCents: 10_000 }],
  })
  expect((await post(`/tickets/${sale.id}/refund`, { clientId: randomUUID(), items: [{ productId: OIL, quantity: 1 }] })).kind).toBe('refund')
  expect(await all()).toMatchObject({ discount: [{ netCents: 5_000 }], tax: [{ netCents: 4_500, baseCents: 45_000 }], option: [{ netCents: 5_000 }] })
  const csv = await call('get', '/reports/sales.csv').query({ by: 'tax', from: today, to: today })
  expect(csv.text).toContain('Taxe;Ventes;Ventes taxées hors taxe HTG;Taxe HTG\r\nTCA 10 %;1;450,00;45,00')
})

it('gives the home screen for all the shops or for one seller', async () => {
  const summary = async (query: object) => (await call('get', '/reports/summary').query({ from: today, to: today, ...query })).body
  const sellerId = (await pool.query(`SELECT id FROM employees WHERE role = 'seller'`)).rows[0].id
  const all = await summary({ store: 'all' })
  expect(all.current).toMatchObject({ netCents: 240_000, saleCount: 3 })
  expect(all.payments).toMatchObject([{ name: 'Espèces', amountCents: 240_000, count: 3 }]) // one line for the two shops
  expect(all.series.points.reduce((sum: number, p: { netCents: number }) => sum + p.netCents, 0)).toBe(240_000)
  expect(new Set(all.stockAlerts.map((a: { storeName: string }) => a.storeName)).size).toBe(2)
  const mine = await summary({ employeeId: sellerId })
  expect(mine.current).toMatchObject({ netCents: 120_000, refundCount: 1 }) // paid back by the owner, taken from the seller
  expect(mine.topProducts).toHaveLength(2)
  const other = await strangerShop()
  expect((await call('get', '/reports/summary').query({ from: today, to: today, store: other.storeId })).status).toBe(403)
})
