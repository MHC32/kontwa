import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_OWNER_PIN, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { installTill } from './helpers.js'

const app = createApp()
const RICE = 1 // 750 HTG
const MANAGER_PIN = '4444'
const ALL = ['discount', 'cancel', 'refund', 'tickets', 'cash', 'reports', 'items', 'stock', 'customers', 'team', 'settings']
let owner = ''
let manager = '' // signed in to the back-office
let seller = '' // at the till, with a PIN
let till = ''
let cash = 0

const call = (method: 'get' | 'post' | 'put', path: string, token: string, body?: object) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)
const login = async (identifier: string, password = DEMO_PASSWORD) =>
  (await request(app).post('/auth/login').send({ identifier, password })).body.token as string
const enter = (pin: string) => request(app).post('/auth/pin').send({ device: till, pin })
const allow = (rights: { seller?: string[]; manager?: string[] }) =>
  call('put', '/settings/rights', owner, { seller: ['cash'], manager: ALL, ...rights })
const sell = async (token = seller, more: object = {}) =>
  call('post', '/tickets', token, {
    clientId: randomUUID(),
    items: [{ productId: RICE, quantity: 1 }],
    payments: [{ methodId: cash, tenderedCents: 100_000 }],
    ...more,
  })

beforeEach(async () => {
  await migrate()
  await seed()
  till = await installTill(1)
  owner = await login(DEMO_OWNER_EMAIL)
  const person = {
    fullName: 'Rose',
    role: 'manager',
    email: 'rose@kontwa.app',
    phone: null,
    commissionRate: 0,
    password: 'rose-rose',
    pin: MANAGER_PIN,
  }
  expect((await call('post', '/employees', owner, person)).status).toBe(201)
  manager = await login('rose@kontwa.app', 'rose-rose')
  seller = (await enter(DEMO_SELLER_PIN)).body.token
  cash = (await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0]!.id
})
afterAll(() => pool.end())

describe('what each role may do', () => {
  it('is chosen by the owner, and holds at the next request', async () => {
    expect((await call('get', '/settings/rights', manager)).body).toEqual({ seller: ['cash'], manager: ALL })
    expect((await call('get', '/reports/sales?by=item&from=2026-01-01&to=2026-01-31', manager)).status).toBe(200)
    expect((await allow({ manager: ['items'] })).status).toBe(200)
    expect((await call('get', '/me', manager)).body.rights).toEqual(['items'])
    for (const path of ['/reports/sales?by=item&from=2026-01-01&to=2026-01-31', '/store/tickets', '/store/timecards?from=2026-01-01&to=2026-01-31'])
      expect([path, (await call('get', path, manager)).status]).toEqual([path, 403])
    expect((await call('post', '/categories', manager, { name: 'Quincaillerie', color: '#b4c0f0' })).status).toBe(201)
    expect((await call('put', '/settings/store', manager, { name: 'Pris', address: '' })).status).toBe(403)
    expect((await call('post', '/suppliers', manager, { name: 'Dépôt' })).status).toBe(403)
    const person = { fullName: 'Ami', role: 'seller', email: null, phone: null, commissionRate: 0, pin: null }
    expect((await call('post', '/employees', manager, person)).status).toBe(403)
    const { rows } = await pool.query(`SELECT id FROM employees WHERE role = 'seller'`)
    expect((await call('put', `/employees/${rows[0].id}/pin`, manager, { pin: '9999' })).status).toBe(403)
  })

  it('never takes anything from the owner, and is never changed by a manager', async () => {
    await allow({ manager: [], seller: [] })
    expect((await call('get', '/me', owner)).body.rights).toEqual(ALL)
    expect((await call('put', '/settings/rights', manager, { seller: [], manager: ALL })).status).toBe(403)
    expect((await allow({ seller: ['settings'] })).status).toBe(400) // the back-office stays closed to sellers
  })

  it('lets a seller refund and see every ticket once the owner says so', async () => {
    const { body: sale } = await sell(owner)
    const refund = () => call('post', `/tickets/${sale.id}/refund`, seller, { clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] })
    expect((await call('get', `/tickets/${sale.id}`, seller)).status).toBe(403)
    expect((await call('get', '/store/tickets', seller)).status).toBe(403)
    await allow({ seller: ['refund', 'tickets'] })
    expect((await enter(DEMO_SELLER_PIN)).body.employee.rights).toEqual(['refund', 'tickets'])
    expect((await call('get', '/store/tickets', seller)).body.tickets[0]).toMatchObject({ id: sale.id })
    expect((await refund()).status).toBe(201)
    expect((await call('get', `/tickets/${sale.id}`, seller)).body).toMatchObject({ refundedCents: 75_000, approvedByName: null })
  })

  it('stops a seller from moving cash without a sale', async () => {
    const { body: shift } = await call('post', '/shifts', seller, { clientId: randomUUID(), floatCents: 10_000 })
    const move = (more = {}) =>
      call('post', `/shifts/${shift.id}/movements`, seller, { clientId: randomUUID(), amountCents: -5_000, reason: 'Glace', ...more })
    expect((await move()).status).toBe(201)
    await allow({ seller: [] })
    expect((await move()).body.error.code).toBe('approval_required')
    expect((await move({ approverPin: MANAGER_PIN })).body.movements).toMatchObject([{ approvedByName: null }, { approvedByName: 'Rose' }])
  })
})

describe('a manager’s PIN at the till', () => {
  it('allows one cancel, one refund and one reserved discount, and is remembered', async () => {
    const [first, second] = [(await sell()).body, (await sell()).body]
    const cancel = (approverPin?: string) => call('post', `/tickets/${first.id}/cancel`, seller, { reason: 'Erreur', approverPin })
    expect((await cancel()).body.error.code).toBe('approval_required')
    expect((await cancel(MANAGER_PIN)).status).toBe(200)
    expect((await call('get', `/tickets/${first.id}`, seller)).body).toMatchObject({ cancelledByName: 'Vendeur Démo', cancelApprovedByName: 'Rose' })

    const refund = { clientId: randomUUID(), items: [{ productId: RICE, quantity: 1 }] }
    expect((await call('post', `/tickets/${second.id}/refund`, seller, refund)).body.error.code).toBe('approval_required')
    const paid = await call('post', `/tickets/${second.id}/refund`, seller, { ...refund, approverPin: MANAGER_PIN })
    expect(paid.status).toBe(201)
    expect((await call('post', `/tickets/${second.id}/refund`, seller, refund)).status).toBe(200) // sent again after a lost answer
    expect((await call('get', `/tickets/${paid.body.id}`, seller)).body.approvedByName).toBe('Rose')

    const { body: gift } = await call('post', '/discounts', owner, { name: 'Amie', kind: 'percent', value: 1_000, restricted: true })
    expect((await sell(seller, { discountIds: [gift.id] })).body.error.code).toBe('approval_required')
    const sold = await sell(seller, { discountIds: [gift.id], approverPin: MANAGER_PIN })
    expect(sold.body.totalCents).toBe(67_500)
    expect((await call('get', `/tickets/${sold.body.id}`, seller)).body.approvedByName).toBe('Rose')
  })

  it('refuses a PIN without the right, or from another shop', async () => {
    const { body: sale } = await sell()
    const cancel = (approverPin: string) => call('post', `/tickets/${sale.id}/cancel`, seller, { reason: 'Erreur', approverPin })
    expect((await cancel(DEMO_SELLER_PIN)).body.error.code).toBe('approver_forbidden')
    await allow({ manager: ['refund'] })
    expect((await cancel(MANAGER_PIN)).body.error.code).toBe('approver_forbidden')
    await allow({})
    const { body: other } = await call('post', '/stores', owner, { name: 'Jacmel', address: '' })
    await pool.query(`UPDATE employee_stores SET store_id = $1 WHERE employee_id = (SELECT id FROM employees WHERE full_name = 'Rose')`, [other.id])
    expect((await cancel(MANAGER_PIN)).body.error.code).toBe('invalid_pin')
    expect((await cancel(DEMO_OWNER_PIN)).status).toBe(200)
  })

  it('is not a way to guess PINs: wrong ones lock the till, its keypad included', async () => {
    const ask = (pin: string) => call('post', '/approvals', seller, { right: 'cancel', pin })
    expect((await ask(MANAGER_PIN)).body).toEqual({ approvedByName: 'Rose' })
    for (let i = 0; i < 5; i++) expect((await ask('0000')).status).toBe(422)
    expect((await ask(MANAGER_PIN)).status).toBe(429)
    expect((await enter(DEMO_SELLER_PIN)).status).toBe(429)
  })

  it('counts every wrong try, even with right ones in between', async () => {
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 4; i++) expect((await enter('0000')).status).toBe(401)
      const own = await enter(DEMO_SELLER_PIN)
      expect(own.status).toBe(round < 4 ? 200 : 429)
      if (round === 4) break
    }
  })

  it('works at a till only', async () => {
    const { body: sale } = await sell()
    const token = await login('demo@kontwa.app')
    const res = await call('post', `/tickets/${sale.id}/cancel`, token, { reason: 'Erreur', approverPin: MANAGER_PIN })
    expect(res.body.error.code).toBe('forbidden')
  })
})
