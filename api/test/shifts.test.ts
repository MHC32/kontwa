import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
let owner = ''
let seller = ''
let cash = 0
let card = 0

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put', path: string, token = seller) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
const open = async (token = seller, floatCents = 100_000) => {
  const res = await call('post', '/shifts', token).send({ clientId: randomUUID(), floatCents })
  expect(res.status).toBe(201)
  return res.body.id as number
}
const sell = (quantity = 1, token = seller, payments: object[] = [{ methodId: cash, tenderedCents: 1_000_000 }]) =>
  call('post', '/tickets', token).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity }], payments })
const read = async (id: number) => (await call('get', `/shifts/${id}`, owner)).body
const close = (id: number, countedCents: number, token = seller) => call('post', `/shifts/${id}/close`, token).send({ countedCents })

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  const { rows } = await pool.query<{ id: number; kind: string }>('SELECT id, kind FROM payment_methods')
  cash = rows.find((m) => m.kind === 'cash')!.id
  card = rows.find((m) => m.kind === 'card')!.id
})
afterAll(() => pool.end())

describe('opening', () => {
  it('opens one drawer per person, and knows a request sent twice', async () => {
    const body = { clientId: randomUUID(), floatCents: 50_000 }
    expect((await call('post', '/shifts').send(body)).status).toBe(201)
    expect((await call('post', '/shifts').send(body)).status).toBe(200)
    expect((await call('post', '/shifts').send({ ...body, floatCents: 1 })).status).toBe(422)
    expect((await call('post', '/shifts').send({ ...body, clientId: randomUUID() })).body.error.code).toBe('shift_already_open')
    await open(owner)
    expect((await call('get', '/store/shifts', owner)).body).toMatchObject({ total: 2 })
  })

  it('refuses a sale without a drawer only where the shop asks for one', async () => {
    expect((await sell()).status).toBe(201)
    expect((await call('put', '/settings/shifts').send({ required: true })).status).toBe(403)
    await call('put', '/settings/shifts', owner).send({ required: true })
    expect((await call('get', '/shifts/current')).body).toEqual({ required: true, shift: null })
    expect((await sell()).body.error.code).toBe('shift_required')
    await open()
    expect((await sell()).status).toBe(201)
  })
})

describe('the cash expected', () => {
  it('follows sales, refunds, cards and cash in or out, and nothing else', async () => {
    const id = await open()
    const first = (await sell(2)).body.id // +1 500
    await sell(1, seller, [{ methodId: card, amountCents: 75_000 }]) // not cash
    await sell(1, owner) // the owner has no drawer open
    await call('post', `/tickets/${first}/refund`, owner).send({ clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] }) // −750
    const out = { clientId: randomUUID(), amountCents: -20_000, reason: 'Transport' }
    expect((await call('post', `/shifts/${id}/movements`).send(out)).status).toBe(201)
    expect((await call('post', `/shifts/${id}/movements`).send(out)).status).toBe(200)
    await call('post', `/shifts/${id}/movements`, owner).send({ clientId: randomUUID(), amountCents: 5_000, reason: 'Monnaie' })
    const shift = await read(id)
    expect(shift.cash).toEqual({
      salesCents: 150_000,
      refundsCents: 75_000,
      cancelledCents: 0,
      cardsCents: 0,
      paidInCents: 5_000,
      paidOutCents: 20_000,
    })
    expect(shift.expectedCents).toBe(100_000 + 150_000 - 75_000 + 5_000 - 20_000)
    expect(shift.payments).toEqual([
      { name: 'Carte', kind: 'card', amountCents: 75_000 },
      { name: 'Espèces', kind: 'cash', amountCents: 75_000 },
    ])
  })

  it('counts a card topped up with cash, and the cash given back when it is cancelled', async () => {
    const id = await open(owner, 0)
    const made = (await call('post', '/store-cards', owner).send({ holderName: 'Marie', pin: '4321' })).body
    const top = (methodId: number) =>
      call('post', `/store-cards/${made.id}/top-ups`, owner).send({ clientId: randomUUID(), amountCents: 40_000, methodId })
    expect((await top(cash)).status).toBe(201)
    expect((await top(card)).status).toBe(201)
    expect((await read(id)).expectedCents).toBe(40_000)
    const { rows } = await pool.query(`SELECT id FROM store_card_movements WHERE method_id = $1`, [cash])
    await call('post', `/store-cards/${made.id}/top-ups/${rows[0].id}/cancel`, owner).send({ reason: 'Erreur' })
    expect((await read(id)).expectedCents).toBe(0)
  })

  it('takes a cancelled sale out of the drawer still open, or of the manager’s', async () => {
    const id = await open()
    const [a, b] = [(await sell()).body.id, (await sell()).body.id]
    await call('post', `/tickets/${a}/cancel`, owner).send({ reason: 'Erreur' })
    expect((await read(id)).expectedCents).toBe(100_000 + 75_000)
    await close(id, 175_000)
    const later = await open(owner, 100_000)
    await call('post', `/tickets/${b}/cancel`, owner).send({ reason: 'Retour' })
    expect((await read(later)).expectedCents).toBe(100_000 - 75_000)
    const closed = await read(id)
    expect([closed.expectedCents, closed.cash.salesCents - closed.cash.cancelledCents]).toEqual([175_000, 75_000]) // a closed drawer never moves
  })
})

describe('closing', () => {
  it('hides what is expected from the seller until the drawer is counted', async () => {
    const id = await open()
    await sell()
    const before = (await call('get', '/shifts/current')).body.shift
    expect(before).toMatchObject({ id, saleCount: 1, floatCents: 100_000 })
    for (const secret of ['expectedCents', 'cash', 'payments']) expect(before).not.toHaveProperty(secret)
    expect((await close(id, 170_000)).body).toMatchObject({ expectedCents: 175_000, countedCents: 170_000, gapCents: -5_000 })
    expect((await close(id, 170_000)).status).toBe(200) // the answer was lost
    expect((await close(id, 175_000)).body.error.code).toBe('shift_closed')
    expect((await call('post', `/shifts/${id}/movements`).send({ clientId: randomUUID(), amountCents: 1, reason: 'x' })).status).toBe(409)
  })

  it('never loses a sale made while the drawer closes', async () => {
    const id = await open()
    const [closing, ...sales] = await Promise.all([close(id, 0), sell(), sell(), sell()])
    expect([closing.status, ...sales.map((s) => s.status)]).toEqual([200, 201, 201, 201])
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM tickets WHERE shift_id = $1', [id])
    expect((await read(id)).expectedCents).toBe(100_000 + rows[0].n * 75_000)
  })

  it('is for the person at the drawer or a manager, never a seller beside them nor another shop', async () => {
    const mine = await open()
    const boss = await open(owner)
    expect((await close(boss, 0)).status).toBe(404)
    expect((await call('get', `/shifts/${boss}`)).status).toBe(404)
    expect((await call('get', '/store/shifts')).status).toBe(403)
    const other = await strangerShop()
    const { rows } = await pool.query(
      `WITH e AS (INSERT INTO employees (business_id, store_id, full_name, email, password_hash) VALUES ($1, $2, 'X', 'x@x.x', 'x') RETURNING id)
       INSERT INTO shifts (store_id, employee_id, client_id, float_cents) SELECT $2, id, gen_random_uuid(), 0 FROM e RETURNING id`,
      [other.businessId, other.storeId],
    )
    expect((await close(rows[0].id, 0, owner)).status).toBe(404)
    expect((await close(mine, 100_000, owner)).body).toMatchObject({ closedByName: 'Patronne Démo', gapCents: 0 })
    await pool.query(`UPDATE employees SET role = 'manager' WHERE email = $1`, [DEMO_EMAIL])
    expect((await close(boss, 0)).status).toBe(403)
  })
})

it('lists the drawers of some days, and exports them', async () => {
  await sell() // no drawer: not in any
  const id = await open()
  await sell()
  await close(id, 170_000)
  const day = (await pool.query(`SELECT to_char(now() AT TIME ZONE 'America/Port-au-Prince', 'YYYY-MM-DD') AS d`)).rows[0].d
  const list = async (query: object) => (await call('get', '/store/shifts', owner).query(query)).body.total
  expect([await list({ from: day, to: day }), await list({ from: '2020-01-01', to: '2020-01-02' }), await list({})]).toEqual([1, 0, 1])
  expect((await call('get', '/store/shifts', owner).query({ from: day })).status).toBe(400)
  const { text } = await call('get', '/store/shifts.csv', owner).query({ from: day, to: day })
  const [header, line] = text.replace('\uFEFF', '').split('\r\n')
  expect(header!.split(';')).toHaveLength(14)
  expect(line).toMatch(/^Vendeur Démo;.*;1000,00;750,00;0,00;0,00;0,00;0,00;0,00;1750,00;1700,00;-50,00;$/)
  expect((await call('get', '/store/shifts.csv')).status).toBe(403)
})
