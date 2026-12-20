import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
let owner = ''
let seller = ''
let sellerId = 0

const call = (method: 'get' | 'post' | 'put', path: string, token: string, body?: object) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)
const login = async (identifier: string, password = DEMO_PASSWORD) =>
  (await request(app).post('/auth/login').send({ identifier, password })).body.token as string
const list = async (query = 'from=2026-03-01&to=2026-03-31', token = owner) => (await call('get', `/store/timecards?${query}`, token)).body
const add = (inAt: string, outAt: string, token = owner, employeeId = sellerId) =>
  call('post', '/store/timecards', token, { employeeId, inAt, outAt, reason: 'Oubli' })

beforeEach(async () => {
  await migrate()
  await seed()
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  sellerId = (await pool.query<{ id: number }>(`SELECT id FROM employees WHERE role = 'seller'`)).rows[0]!.id
})
afterAll(() => pool.end())

describe('clocking in and out', () => {
  it('keeps one open card, however often it is sent', async () => {
    expect((await call('get', '/timecards/mine', seller)).body).toEqual({ open: null, todayMinutes: 0 })
    const [a, b] = await Promise.all([call('post', '/timecards/in', seller), call('post', '/timecards/in', seller)])
    expect(a.body.open.id).toBe(b.body.open.id)
    await pool.query(`UPDATE timecards SET in_at = now() - interval '2 minutes'`)
    expect((await call('get', '/timecards/mine', seller)).body.open).toMatchObject({ storeName: 'Boutik Solèy' })
    expect((await call('post', '/timecards/out', seller)).body.open).toBeNull()
    expect((await call('post', '/timecards/out', seller)).status).toBe(200)
    expect((await pool.query('SELECT count(*)::int AS n FROM timecards WHERE out_at IS NOT NULL')).rows[0].n).toBe(1)
  })
})

describe('the hours of the team', () => {
  it('adds them up by person, a night counting on the day it starts', async () => {
    expect((await add('2026-03-10T08:00:00-04:00', '2026-03-10T12:30:00-04:00')).status).toBe(201)
    expect((await add('2026-03-31T22:00:00-04:00', '2026-04-01T06:00:00-04:00')).status).toBe(201)
    const { timecards, people } = await list()
    expect(timecards.map((c: { day: string; minutes: number }) => [c.day, c.minutes])).toEqual([
      ['2026-03-31', 480],
      ['2026-03-10', 270],
    ])
    expect(people).toEqual([{ employeeId: sellerId, employeeName: 'Vendeur Démo', minutes: 750, cards: 2, here: false }])
    expect((await list('from=2026-04-01&to=2026-04-30')).timecards).toEqual([])
    const csv = (await call('get', '/store/timecards.csv?from=2026-03-01&to=2026-03-31', owner)).text
    expect(csv).toContain('Vendeur Démo;2026-03-10;08:00;2026-03-10 12:30;4,50;oui')
  })

  it('corrects and removes a card, and keeps what was there before', async () => {
    const { id } = (await add('2026-03-10T08:00:00-04:00', '2026-03-10T12:00:00-04:00')).body
    const change = (body: object) => call('put', `/store/timecards/${id}`, owner, { reason: 'Parti plus tard', ...body })
    expect((await change({ inAt: '2026-03-10T08:00:00-04:00', outAt: '2026-03-10T17:00:00-04:00' })).status).toBe(204)
    expect((await list()).timecards[0]).toMatchObject({
      minutes: 540,
      edits: [
        { kind: 'added', byName: 'Patronne Démo', oldInAt: null },
        { kind: 'changed', reason: 'Parti plus tard', oldOutAt: expect.stringContaining('2026-03-10T') },
      ],
    })
    expect((await change({ inAt: '2026-03-10T08:00:00-04:00', outAt: '2026-03-10T07:00:00-04:00' })).status).toBe(400)
    expect((await change({ inAt: '2026-03-10T08:00:00-04:00', outAt: '2026-03-12T08:00:00-04:00' })).status).toBe(400) // two days
    expect((await call('post', `/store/timecards/${id}/remove`, owner, { reason: 'Doublon' })).status).toBe(204)
    expect((await call('post', `/store/timecards/${id}/remove`, owner, { reason: 'Doublon' })).status).toBe(404)
    expect((await list()).timecards).toEqual([])
    await expect(pool.query('DELETE FROM timecard_edits')).rejects.toThrow('append-only')
  })

  it('refuses two cards on the same hours, the open one included', async () => {
    await add('2026-03-10T08:00:00-04:00', '2026-03-10T12:00:00-04:00')
    expect((await add('2026-03-10T11:00:00-04:00', '2026-03-10T13:00:00-04:00')).body.error.code).toBe('timecard_overlap')
    expect((await add('2026-03-10T12:00:00-04:00', '2026-03-10T13:00:00-04:00')).status).toBe(201)
    const twice = await Promise.all([1, 2].map(() => add('2026-03-11T08:00:00-04:00', '2026-03-11T12:00:00-04:00')))
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409])
  })

  it('nobody writes their own hours, but the owner', async () => {
    const person = { fullName: 'Rose', role: 'manager', email: 'rose@kontwa.app', phone: null, commissionRate: 0, password: 'rose-rose', pin: null }
    const { id: roseId } = (await call('post', '/employees', owner, person)).body
    const rose = await login('rose@kontwa.app', 'rose-rose')
    const day = ['2026-03-10T08:00:00-04:00', '2026-03-10T12:00:00-04:00'] as const
    expect((await add(...day, rose, roseId)).body.error.code).toBe('own_hours')
    expect((await add(...day, owner, roseId)).status).toBe(201)
    expect((await add(...day, rose)).status).toBe(201)
    expect(
      (await list(undefined, rose)).timecards.map((c: { employeeId: number; editable: boolean }) => [c.employeeId === roseId, c.editable]),
    ).toEqual(
      expect.arrayContaining([
        [true, false],
        [false, true],
      ]),
    )
    expect((await add(...day, seller)).status).toBe(403)
  })

  it('never touches another business', async () => {
    const other = await strangerShop()
    const { rows } = await pool.query(
      `WITH e AS (INSERT INTO employees (business_id, store_id, full_name, role) VALUES ($1, $2, 'Autre', 'seller') RETURNING id)
       INSERT INTO timecards (store_id, employee_id, in_at) SELECT $2, id, '2026-03-10T08:00:00Z' FROM e RETURNING id, employee_id`,
      [other.businessId, other.storeId],
    )
    expect((await add('2026-03-12T08:00:00Z', '2026-03-12T09:00:00Z', owner, rows[0].employee_id)).status).toBe(404)
    expect((await call('post', `/store/timecards/${rows[0].id}/remove`, owner, { reason: 'x' })).status).toBe(404)
    expect((await list()).timecards).toEqual([])
  })
})
