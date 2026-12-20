import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { changesBetween } from '../src/kitchen.js'
import { installTill, strangerShop } from './helpers.js'

const app = createApp()
let owner = ''
let till = '' // a seller, with their PIN, on an installed till
let cash = 0
let store = 0
let dish = { id: 0, categoryId: 0 }
let drink = { id: 0, categoryId: 0 }
let tables: Array<{ id: number; name: string }> = []

const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token = till) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const line = (productId: number, quantity: number, note = '') => ({ productId, quantity, note })
const order = (body: object = {}) =>
  call('post', '/open-tickets').send({
    clientId: randomUUID(),
    name: tables[0]!.name,
    tableId: tables[0]!.id,
    service: 'here',
    items: [line(dish.id, 2, 'Sans piment'), line(drink.id, 2)],
    ...body,
  })
type Slip = { id: number; stationName: string; name: string; lines: Array<{ id: number; quantity: number; note: string | null; done: boolean }> }
const kitchen = async (query = '') => (await call('get', `/kitchen${query}`)).body.orders as Slip[]
const pay = (body: object) =>
  call('post', '/tickets').send({ clientId: randomUUID(), service: 'here', payments: [{ methodId: cash, tenderedCents: 1_000_000 }], ...body })

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  const method = await pool.query(`SELECT id, store_id FROM payment_methods WHERE kind = 'cash' ORDER BY id LIMIT 1`)
  cash = method.rows[0].id
  store = method.rows[0].store_id
  const items = await pool.query<{ id: number; categoryId: number }>(
    `SELECT DISTINCT ON (category_id) id, category_id AS "categoryId" FROM products WHERE category_id IS NOT NULL AND price_cents IS NOT NULL AND sold_by = 'unit' ORDER BY category_id, id LIMIT 2`,
  )
  ;[dish, drink] = items.rows as [typeof dish, typeof drink]
  await call('put', '/restaurant', owner).send({ enabled: true })
  await call('post', '/restaurant/tables', owner).send({ room: 'Terrasse', names: ['Table 1', 'Table 2'] })
  await call('post', '/restaurant/stations', owner).send({ name: 'Cuisine', categoryIds: [dish.categoryId] })
  await call('post', '/restaurant/stations', owner).send({ name: 'Bar', categoryIds: [drink.categoryId] })
  tables = (await call('get', '/restaurant', owner)).body.tables
  till = (
    await request(app)
      .post('/auth/pin')
      .send({ device: await installTill(store), pin: '2222' })
  ).body.token
})
afterAll(() => pool.end())

it('tells the kitchen only what changed', () => {
  const a = { productId: 1, quantity: 2, optionIds: [], note: '' }
  expect(changesBetween([a], [a])).toEqual([])
  expect(changesBetween([a], [{ ...a, quantity: 3 }])).toMatchObject([{ quantity: 1 }])
  // Another note is another dish: the old one is stopped, the new one is made.
  expect(changesBetween([a], [{ ...a, note: 'Sans sel' }])).toMatchObject([
    { quantity: 2, note: 'Sans sel' },
    { quantity: -2, note: '' },
  ])
})

describe('an order at a table', () => {
  it('goes to each station, then only what is added, and is paid with its table on the receipt', async () => {
    const { body: open } = await order()
    expect((await kitchen()).map((s) => [s.stationName, s.name, s.lines[0]!.quantity, s.lines[0]!.note])).toEqual([
      ['Cuisine', 'Table 1', 2, 'Sans piment'],
      ['Bar', 'Table 1', 2, null],
    ])
    const items = [line(dish.id, 2, 'Sans piment'), line(drink.id, 3)]
    const change = { name: 'Table 1', tableId: tables[0]!.id, service: 'here', version: 1, items }
    await call('put', `/open-tickets/${open.id}`).send(change)
    expect((await kitchen()).slice(2)).toMatchObject([{ stationName: 'Bar', lines: [{ quantity: 1 }] }])

    const sale = await pay({ items, openTicket: { id: open.id, version: 2 } })
    expect(sale.body).toMatchObject({ service: 'here', orderName: 'Table 1' })
    expect(sale.body.items.map((i: { note: string }) => i.note).sort()).toEqual(['Sans piment', null].sort())
    expect(await kitchen()).toHaveLength(3) // nothing new to make
  })

  it('cannot share its table, and may move to a free one', async () => {
    const { body: open } = await order()
    expect((await order()).body.error.code).toBe('table_taken')
    const items = [line(dish.id, 2, 'Sans piment'), line(drink.id, 2)]
    await call('put', `/open-tickets/${open.id}`).send({ name: 'Table 2', tableId: tables[1]!.id, version: 1, items })
    expect((await order()).status).toBe(201)
    expect((await kitchen())[0]!.name).toBe('Table 2') // the slip follows the customers
  })

  it('loses a dish only with the agreement of a manager, who stops the kitchen too', async () => {
    const { body: open } = await order()
    const less = { name: 'Table 1', version: 1, items: [line(drink.id, 2)] }
    expect((await call('put', `/open-tickets/${open.id}`).send(less)).body.error.code).toBe('approval_required')
    // Nor by paying less than what was served.
    expect((await pay({ items: less.items, openTicket: { id: open.id, version: 1 } })).body.error.code).toBe('approval_required')
    expect((await call('put', `/open-tickets/${open.id}`).send({ ...less, approverPin: '1111' })).status).toBe(200)
    expect((await kitchen()).at(-1)).toMatchObject({ stationName: 'Cuisine', lines: [{ quantity: -2 }] })
  })

  it('is split between friends and put together again, without a dish lost or made twice', async () => {
    const { body: open } = await order()
    const split = (body: object) =>
      call('post', `/open-tickets/${open.id}/split`).send({ version: 1, clientId: randomUUID(), name: 'Nadia', items: [line(drink.id, 1)], ...body })
    expect((await split({ items: [line(drink.id, 3)] })).body.error.code).toBe('split_too_much')
    expect((await split({ items: [line(dish.id, 2, 'Sans piment'), line(drink.id, 2)] })).body.error.code).toBe('split_everything')
    const clientId = randomUUID()
    const { body: friend } = await split({ clientId })
    expect((await split({ clientId })).body.id).toBe(friend.id) // resent: split once
    const linesOf = async (id: number) =>
      (await call('get', `/open-tickets/${id}`)).body.lines.map((l: { item: { id: number }; quantity: number }) => [l.item.id, l.quantity])
    expect([await linesOf(open.id), await linesOf(friend.id)]).toEqual([
      [
        [dish.id, 2],
        [drink.id, 1],
      ],
      [[drink.id, 1]],
    ])
    const merge = () => call('post', `/open-tickets/${open.id}/merge`).send({ version: 2, other: { id: friend.id, version: 1 } })
    expect((await Promise.all([merge(), merge()])).map((r) => r.status).sort()).toEqual([200, 409])
    expect(await linesOf(open.id)).toEqual([
      [dish.id, 2],
      [drink.id, 2],
    ])
    expect(await kitchen()).toHaveLength(2)
  })

  it('thrown away, tells the kitchen to stop', async () => {
    const { body: open } = await order()
    await call('post', `/open-tickets/${open.id}/discard`).send({ approverPin: '1111' })
    expect((await kitchen()).slice(2).map((s) => s.lines[0]!.quantity)).toEqual([-2, -2])
  })
})

describe('the kitchen', () => {
  it('ticks dishes, finishes a slip and takes it back', async () => {
    await pay({ items: [line(dish.id, 1)] }) // straight from the counter, without a table
    const [slip] = await kitchen()
    expect(slip!.name).toMatch(/^Comptoir .{3}$/)
    await call('post', `/kitchen/lines/${slip!.lines[0]!.id}`).send({ done: true })
    expect((await kitchen())[0]!.lines[0]!.done).toBe(true)
    await call('post', `/kitchen/orders/${slip!.id}`).send({ done: true })
    expect(await kitchen()).toEqual([])
    expect(await kitchen('?done=true')).toMatchObject([{ id: slip!.id }])
    await call('post', `/kitchen/orders/${slip!.id}`).send({ done: false })
    expect(await kitchen()).toHaveLength(1)
  })

  it('hears nothing from a shop that is not a restaurant, and nothing of another business', async () => {
    await order()
    const [slip] = await kitchen()
    const other = await strangerShop()
    await pool.query('UPDATE kitchen_orders SET store_id = $1 WHERE id = $2', [other.storeId, slip!.id])
    expect((await call('post', `/kitchen/orders/${slip!.id}`).send({ done: true })).status).toBe(404)
    expect((await call('post', `/kitchen/lines/${slip!.lines[0]!.id}`).send({ done: true })).status).toBe(404)
    expect(await kitchen()).toHaveLength(1)
    await call('put', '/restaurant', owner).send({ enabled: false })
    await pay({ items: [line(dish.id, 1)] })
    expect(await kitchen()).toHaveLength(1)
  })
})

it('spares what is taken away from a tax, and counts the sales by service', async () => {
  const tax = { name: 'Service', rate: 1_000, included: false, byDefault: true, storeIds: [store], services: ['here'], everyItem: true }
  expect((await call('post', '/taxes', owner).send(tax)).status).toBe(201)
  const here = (await pay({ items: [line(dish.id, 1)] })).body
  const away = (await pay({ items: [line(dish.id, 1)], service: 'takeaway' })).body
  expect(here.taxes).toMatchObject([{ name: 'Service' }])
  expect(away.taxes).toEqual([])
  expect(here.totalCents).toBe(Math.round(away.totalCents * 1.1))
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())
  const report = await call('get', '/reports/sales', owner).query({ by: 'service', from: day, to: day })
  expect(report.body.rows.map((r: { name: string }) => r.name).sort()).toEqual(['Sur place', 'À emporter'].sort())
})

it('lets only the settings right change the room, and gives a category to one station', async () => {
  const seller = await login(DEMO_EMAIL)
  expect((await call('put', '/restaurant', seller).send({ enabled: false })).status).toBe(403)
  expect((await call('post', '/restaurant/tables', owner).send({ room: 'Salle', names: ['table 1'] })).body.error.code).toBe('table_exists')
  await call('post', '/restaurant/stations', owner).send({ name: 'Grill', categoryIds: [dish.categoryId] })
  expect((await call('get', '/restaurant')).body.stations).toMatchObject([
    { name: 'Cuisine', categoryIds: [] },
    { name: 'Bar', categoryIds: [drink.categoryId] },
    { name: 'Grill', categoryIds: [dish.categoryId] },
  ])
  // A table removed in the middle of a meal: the order goes on.
  const { body: open } = await order()
  await call('delete', `/restaurant/tables/${tables[0]!.id}`, owner)
  expect((await call('get', `/open-tickets/${open.id}`)).body).toMatchObject({ name: 'Table 1', tableId: null })
})
