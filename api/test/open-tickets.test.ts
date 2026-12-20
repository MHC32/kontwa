import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { installTill, putItem, strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
let owner = ''
let seller = ''
let cash = 0
let store = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token = seller) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const rice = (quantity: number) => ({ productId: RICE, quantity })
const aside = (body: object = {}) =>
  call('post', '/open-tickets').send({ clientId: randomUUID(), name: 'Table 4', note: 'Sans sel', items: [rice(2)], ...body })
const pay = (body: object) =>
  call('post', '/tickets').send({ clientId: randomUUID(), items: [rice(2)], payments: [{ methodId: cash, tenderedCents: 1_000_000 }], ...body })
const stock = async () =>
  Number((await pool.query('SELECT stock FROM store_products WHERE product_id = $1 AND store_id = $2', [RICE, store])).rows[0].stock)

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  const { rows } = await pool.query(`SELECT id, store_id FROM payment_methods WHERE kind = 'cash' ORDER BY id LIMIT 1`)
  cash = rows[0].id
  store = rows[0].store_id
})
afterAll(() => pool.end())

describe('a ticket put aside', () => {
  it('sells nothing until it is paid, and is paid once, by any till', async () => {
    const before = await stock()
    const { body: open, status } = await aside()
    expect(status).toBe(201)
    expect(await stock()).toBe(before)
    expect((await call('get', '/open-tickets', owner)).body.openTickets).toMatchObject([{ name: 'Table 4', lineCount: 1, grossCents: 150_000 }])
    const { body: again } = await call('get', `/open-tickets/${open.id}`, owner)
    expect(again).toMatchObject({
      note: 'Sans sel',
      customer: null,
      goneItems: [],
      lines: [{ quantity: 2, options: [], item: { id: RICE, priceCents: 75_000 } }],
    })
    expect(again.lines[0].item).not.toHaveProperty('costCents')

    const both = await Promise.all([
      pay({ openTicket: { id: open.id, version: 1 }, note: again.note }),
      pay({ openTicket: { id: open.id, version: 1 } }),
    ])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await stock()).toBe(before - 2)
    expect((await call('get', '/open-tickets')).body.openTickets).toEqual([])
  })

  it('tells the second till that the ticket changed, instead of losing what the first one added', async () => {
    const { body: open } = await aside()
    const change = (quantity: number) => call('put', `/open-tickets/${open.id}`).send({ name: 'Table 4', version: 1, items: [rice(quantity)] })
    expect((await change(3)).body).toEqual({ id: open.id, version: 2 })
    expect((await change(9)).body.error.code).toBe('open_ticket_changed')
    expect((await pay({ openTicket: { id: open.id, version: 1 } })).body.error.code).toBe('open_ticket_changed') // the third bag would be free
    expect((await call('get', `/open-tickets/${open.id}`)).body.lines).toMatchObject([{ quantity: 3 }])
  })

  it('is put aside once when resent, and names what is no longer sold', async () => {
    const clientId = randomUUID()
    const first = await aside({ clientId })
    const second = await aside({ clientId })
    expect([first.status, second.status, second.body.id]).toEqual([201, 200, first.body.id])
    await pool.query('UPDATE products SET archived_at = now() WHERE id = $1', [RICE])
    expect((await call('get', `/open-tickets/${first.body.id}`)).body).toMatchObject({ lines: [], goneItems: [expect.stringContaining('Riz')] })
  })

  it('is thrown away by someone who may cancel a sale, or with their PIN', async () => {
    const { body: open } = await aside()
    const device = await installTill(store)
    const till = (await request(app).post('/auth/pin').send({ device, pin: '2222' })).body.token
    const discard = (body: object) => call('post', `/open-tickets/${open.id}/discard`, till).send(body)
    expect((await discard({})).body.error.code).toBe('approval_required')
    expect((await discard({ approverPin: '1111' })).status).toBe(204)
    expect((await discard({ approverPin: '1111' })).body.error.code).toBe('open_ticket_gone')
  })

  it('never takes the item, nor opens the ticket, of another business', async () => {
    const other = await strangerShop()
    const item = await putItem(other, 'Ailleurs', 1_000, 5)
    expect((await aside({ items: [{ productId: item, quantity: 1 }] })).status).toBe(404)
    const { body: open } = await aside()
    await pool.query('UPDATE open_tickets SET store_id = $1', [other.storeId])
    expect((await call('get', `/open-tickets/${open.id}`)).status).toBe(409)
    expect((await pay({ openTicket: { id: open.id, version: 1 } })).status).toBe(409)
  })
})

describe('several discounts on one sale', () => {
  it('adds them up on the full price, keeps each one, and gives each its part in the report', async () => {
    const make = async (body: object) => (await call('post', '/discounts', owner).send(body)).body.id
    const ten = await make({ name: 'Dix', kind: 'percent', value: 1_000 })
    const fifty = await make({ name: 'Cinquante', kind: 'amount', value: 5_000 })
    const body = { clientId: randomUUID(), discountIds: [fifty, ten] }
    const sale = (await pay(body)).body
    expect(sale).toMatchObject({
      totalCents: 130_000,
      discounts: [
        { name: 'Dix', cents: 15_000 },
        { name: 'Cinquante', cents: 5_000 },
      ],
    })
    expect((await pay({ ...body, discountIds: [ten, fifty] })).status).toBe(200)
    expect((await pay({ ...body, discountIds: [ten] })).body.error.code).toBe('client_id_reused')
    const report = async () => {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())
      return (await call('get', '/reports/sales', owner).query({ by: 'discount', from: day, to: day })).body.rows
    }
    expect(await report()).toMatchObject([
      { name: 'Dix', netCents: 15_000 },
      { name: 'Cinquante', netCents: 5_000 },
    ])
    await call('post', `/tickets/${sale.id}/refund`, owner).send({ clientId: randomUUID(), items: [rice(1)] })
    expect(await report()).toMatchObject([{ netCents: 7_500 }, { netCents: 2_500 }])
    expect((await pay({ discountIds: [ten, ten] })).status).toBe(400)
  })
})

describe('a sale made without a connection', () => {
  const soldAt = '2026-01-05T15:00:00.000Z'
  const offline = async (change: object = {}) => ({
    soldAt,
    employeeId: (await call('get', '/me')).body.id,
    totalCents: 150_000,
    ...change,
  })
  const known = [{ ...rice(2), unitPriceCents: 75_000 }]

  it('keeps its hour, its seller and the price the customer paid, whatever changed since', async () => {
    await pool.query('UPDATE products SET price_cents = 90000, archived_at = now() WHERE id = $1', [RICE])
    const body = { clientId: randomUUID(), items: known, offline: await offline() }
    const sent = await call('post', '/tickets', owner).send({ ...body, payments: [{ methodId: cash, tenderedCents: 150_000 }] })
    expect(sent.status).toBe(201)
    expect(sent.body).toMatchObject({
      totalCents: 150_000,
      createdAt: soldAt,
      recordedAt: expect.any(String),
      code: `HC${body.clientId.replaceAll('-', '').slice(0, 10).toUpperCase()}`,
    })
    expect((await call('get', `/tickets/${sent.body.id}`, owner)).body.employeeName).toBe('Vendeur Démo')
  })

  it('is recorded once when the first answer was only lost', async () => {
    const clientId = randomUUID()
    const first = await pay({ clientId })
    const later = await pay({ clientId, items: known, offline: await offline() })
    expect([later.status, later.body.id]).toEqual([200, first.body.id])
  })

  it('is refused when its total no longer holds, paid by a card of the shop, or signed by a stranger', async () => {
    expect((await pay({ items: known, offline: await offline({ totalCents: 140_000 }) })).body.error.code).toBe('offline_total_changed')
    expect((await pay({ items: known, offline: await offline(), payments: [{ methodId: cash, points: 1 }] })).status).toBe(400)
    const other = await strangerShop()
    const { rows } = await pool.query(
      `INSERT INTO employees (business_id, store_id, full_name, role, phone, password_hash) VALUES ($1, $2, 'X', 'owner', '+50938880000', 'x') RETURNING id`,
      [other.businessId, other.storeId],
    )
    expect((await pay({ items: known, offline: await offline({ employeeId: rows[0].id }) })).body.error.code).toBe('employee_not_found')
    // With a connection, a price typed over the shop's is still refused.
    expect((await pay({ items: known })).body.error.code).toBe('price_not_editable')
  })

  it('does not ask for a drawer that was closed before it could be sent', async () => {
    await pool.query('UPDATE stores SET shift_required = true')
    expect((await pay({})).body.error.code).toBe('shift_required')
    expect((await pay({ items: known, offline: await offline() })).status).toBe(201)
  })
})
