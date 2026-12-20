import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
let cardId = 0
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string

// Riz (750 HTG) x2 = 1 500 HTG.
const sale = async (token = seller, payment: object = { methodId: cashId, tenderedCents: 150_000 }) => {
  const res = await request(app)
    .post('/tickets')
    .set(as(token))
    .send({ clientId: randomUUID(), items: [{ productId: 1, quantity: 2 }], payments: [payment] })
  expect(res.status).toBe(201)
  return res.body as { id: number; code: string }
}
const refund = (id: number, quantity = 1) =>
  request(app)
    .post(`/tickets/${id}/refund`)
    .set(as(owner))
    .send({ clientId: randomUUID(), items: [{ productId: 1, quantity }] })
const cancel = (id: number) => request(app).post(`/tickets/${id}/cancel`).set(as(owner)).send({ reason: 'Erreur de saisie' })
const list = (query: object = {}, token = owner) => request(app).get('/store/tickets').query(query).set(as(token))
const ids = async (query: object = {}) => ((await list(query)).body.tickets as Array<{ id: number }>).map((t) => t.id)
/** Sets the time of a ticket, in Haiti. */
const at = (id: number, when: string) =>
  pool.query(`UPDATE tickets SET created_at = $2::timestamp AT TIME ZONE 'America/Port-au-Prince' WHERE id = $1`, [id, when])
/** A ticket of another shop: nothing of it may ever show. */
const foreignTicket = async () => {
  const shop = await strangerShop()
  const { rows } = await pool.query<{ id: number }>(
    `WITH e AS (INSERT INTO employees (business_id, store_id, full_name, email, password_hash) VALUES ($1, $2, 'Autre', 'x@autre.test', 'x') RETURNING id, store_id)
     INSERT INTO tickets (code, store_id, employee_id, total_cents) SELECT 'AUTRE1', store_id, id, 100 FROM e RETURNING id`,
    [shop.businessId, shop.storeId],
  )
  return rows[0]!.id
}

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  const methods = (await pool.query<{ id: number; kind: string }>('SELECT id, kind FROM payment_methods')).rows
  cashId = methods.find((m) => m.kind === 'cash')!.id
  cardId = methods.find((m) => m.kind === 'card')!.id
})

afterAll(() => pool.end())

describe('store tickets', () => {
  it('is for managers and owners only, a seller reading their own ticket', async () => {
    const { id } = await sale()
    expect((await list({}, seller)).status).toBe(403)
    expect((await request(app).get(`/tickets/${id}`).set(as(seller))).status).toBe(200)
    expect((await request(app).get('/store/tickets.csv').set(as(seller))).status).toBe(403)
    expect((await request(app).get('/employees').set(as(seller))).status).toBe(403)
  })

  it('lists the tickets of every seller of the store, and of no other store', async () => {
    const a = await sale()
    const b = await sale(owner)
    await foreignTicket()
    const res = await list()
    expect(res.body.tickets.map((t: { id: number }) => t.id)).toEqual([b.id, a.id])
    expect(res.body.tickets[1]).toMatchObject({
      code: a.code,
      kind: 'sale',
      status: 'completed',
      totalCents: 150_000,
      refundedCents: 0,
      employeeName: 'Vendeur Démo',
      methods: ['Espèces'],
      items: [{ name: 'Riz 5 lb', quantity: 2 }],
    })
  })

  it('filters by type, seller and payment method', async () => {
    const plain = await sale()
    const byCard = await sale(owner, { methodId: cardId, amountCents: 150_000 })
    const cancelled = await sale()
    await cancel(cancelled.id)
    const refunded = await sale()
    const refundId = (await refund(refunded.id)).body.id

    expect(await ids({ type: 'sale' })).toEqual([refunded.id, byCard.id, plain.id])
    expect(await ids({ type: 'cancelled' })).toEqual([cancelled.id])
    expect(await ids({ type: 'refund' })).toEqual([refundId])
    expect(await ids({ methodId: cardId })).toEqual([byCard.id])
    const ownerId = (await pool.query(`SELECT id FROM employees WHERE role = 'owner'`)).rows[0].id
    expect(await ids({ employeeId: ownerId, type: 'sale' })).toEqual([byCard.id])
  })

  it('keeps to the period, counted in Haiti days', async () => {
    const late = await sale()
    const next = await sale()
    await at(late.id, '2026-03-10 23:30') // already the 11th in UTC
    await at(next.id, '2026-03-11 00:30')
    expect(await ids({ from: '2026-03-10', to: '2026-03-10' })).toEqual([late.id])
    expect((await list({ from: '2026-03-10' })).status).toBe(400)
    expect((await list({ from: '2026-03-11', to: '2026-03-10' })).status).toBe(400)
  })

  it('finds a ticket by part of its code or an item it holds, wildcards taken literally', async () => {
    const { id, code } = await sale()
    expect(await ids({ search: code.slice(-5).toLowerCase() })).toEqual([id])
    expect(await ids({ search: 'riz 5' })).toEqual([id])
    expect(await ids({ search: 'huile' })).toEqual([])
    expect(await ids({ search: '%' })).toEqual([])
  })

  it('pages by time without repeating or skipping, even for tickets of the same second', async () => {
    const made = [await sale(), await sale(), await sale()]
    for (const t of made) await at(t.id, '2026-03-10 12:00')
    const old = await sale() // the newest id, but the oldest sale
    await at(old.id, '2026-03-09 12:00')

    const first = (await list({ limit: 2 })).body
    const second = (await list({ limit: 2, page: 2 })).body
    const seen = [...first.tickets, ...second.tickets].map((t) => t.id)
    expect(seen).toEqual([made[2]!.id, made[1]!.id, made[0]!.id, old.id])
    expect([first.total, second.total]).toEqual([4, 4])
    // The day cut by the page still shows its full total.
    const day = { day: '2026-03-10', count: 3, netCents: 450_000 }
    expect(first.days).toEqual([day])
    expect(second.days).toEqual([day, { day: '2026-03-09', count: 1, netCents: 150_000 }])
  })

  it('counts every type, and a cancelled sale or a refund never adds to the total', async () => {
    const kept = await sale()
    await cancel((await sale()).id)
    await refund(kept.id)
    const { body } = await list({ type: 'cancelled' })
    expect(body).toMatchObject({ total: 1, counts: { sale: 1, refund: 1, cancelled: 1 }, netCents: 75_000 })
    expect(body.days).toMatchObject([{ count: 1, netCents: 0 }])
  })
})

describe('ticket detail', () => {
  const detail = (id: number) => request(app).get(`/tickets/${id}`).set(as(owner))

  it('says what is left to refund and links the refunds', async () => {
    const { id, code } = await sale()
    const refundTicket = (await refund(id)).body
    const res = await detail(id)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ code, totalCents: 150_000, refundedCents: 75_000, employeeName: 'Vendeur Démo', cancelledAt: null })
    expect(res.body.items).toEqual([
      {
        lineId: expect.any(Number),
        note: null,
        options: [],
        productId: 1,
        name: 'Riz 5 lb',
        quantity: 2,
        unitPriceCents: 75_000,
        lineTotalCents: 150_000,
        discountCents: 0,
        addedTaxes: [],
        soldBy: 'unit',
        refundable: 1,
        refundedCents: 75_000,
      },
    ])
    expect(res.body.payments).toMatchObject([{ name: 'Espèces', amountCents: 150_000, tenderedCents: 150_000, changeCents: 0 }])
    expect(res.body.refunds).toMatchObject([{ id: refundTicket.id, totalCents: 75_000 }])

    const back = (await detail(refundTicket.id)).body
    expect(back.refundOf).toEqual({ id, code })
    expect(back.items[0].refundable).toBe(0)
  })

  it('says who cancelled, when and why, and leaves nothing to refund', async () => {
    const { id } = await sale()
    await cancel(id)
    const { body } = await detail(id)
    expect(body).toMatchObject({ status: 'cancelled', cancelledByName: 'Patronne Démo', cancelReason: 'Erreur de saisie' })
    expect(body.cancelledAt).not.toBeNull()
    expect(body.items[0].refundable).toBe(0)
  })

  it('does not show a ticket of another store', async () => {
    expect((await detail(await foreignTicket())).status).toBe(404)
  })
})

describe('CSV export', () => {
  const csv = (query: object) => request(app).get('/store/tickets.csv').query(query).set(as(owner))
  const DAY = { from: '2026-03-10', to: '2026-03-10' }

  it('exports the filtered period, a refund as a negative amount', async () => {
    const { id, code } = await sale()
    await at(id, '2026-03-10 09:05')
    const back = (await refund(id)).body
    await at(back.id, '2026-03-10 10:00')
    const res = await csv(DAY)
    expect(res.headers['content-type']).toContain('text/csv')
    expect(res.headers['content-disposition']).toContain('tickets-2026-03-10-2026-03-10.csv')
    expect(res.text.split('\r\n')).toEqual([
      '\uFEFFCode;Date;Heure;Type;Vendeur;Paiement;Total HTG',
      `${code};2026-03-10;09:05;Vente;Vendeur Démo;Espèces;1500,00`,
      `${back.code};2026-03-10;10:00;Remboursement;Patronne Démo;Espèces;-750,00`,
      '',
    ])
  })

  it('never lets a name become a spreadsheet formula, and quotes separators', async () => {
    const { id } = await sale()
    await at(id, '2026-03-10 09:05')
    await pool.query(`UPDATE employees SET full_name = '=HYPERLINK("x";"y")' WHERE role = 'seller'`)
    expect((await csv(DAY)).text).toContain(`;"'=HYPERLINK(""x"";""y"")";`)
  })

  it('needs a period', async () => {
    expect((await csv({})).status).toBe(400)
  })
})

describe('sales per employee', () => {
  it('counts a refund against the person who made the sale', async () => {
    const mine = await sale(owner)
    const theirs = await sale()
    await refund(theirs.id) // paid back by the owner
    for (const t of [mine, theirs]) await at(t.id, '2026-03-10 12:00')
    await pool.query(`UPDATE tickets SET created_at = (SELECT created_at FROM tickets WHERE id = $1) WHERE kind = 'refund'`, [mine.id])
    const report = (token: string) => request(app).get('/reports/employees').query({ from: '2026-03-10', to: '2026-03-10' }).set(as(token))
    const people = (await request(app).get('/employees').set(as(owner))).body.employees as Array<{ id: number; role: string }>
    const idOf = (role: string) => people.find((p) => p.role === role)!.id
    expect((await report(owner)).body.employees).toEqual([
      { employeeId: idOf('owner'), saleCount: 1, netCents: 150_000 },
      { employeeId: idOf('seller'), saleCount: 1, netCents: 75_000 },
    ])
    expect((await report(seller)).status).toBe(403)
  })
})

describe('employees list', () => {
  it('gives names and roles, never secrets', async () => {
    const { body } = await request(app).get('/employees').set(as(owner))
    expect(body.employees).toEqual([
      { storeIds: [1], id: expect.any(Number), fullName: 'Patronne Démo', role: 'owner', status: 'active', hasPin: true, commissionRate: 0 },
      { storeIds: [1], id: expect.any(Number), fullName: 'Vendeur Démo', role: 'seller', status: 'active', hasPin: true, commissionRate: 5 },
    ])
  })
})
