import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { addDemoCatalog, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { todayInHaiti } from '../src/subscription.js'
import { CONSOLE, installTill, type Member, resetTeam, strangerShop, teamMember } from './helpers.js'

const app = createApp()
const post = (member: Member, path: string, body: object = {}) => request(app).post(path).set({ Cookie: member.cookie, Origin: CONSOLE }).send(body)
const view = (member: Member, accessId: number, path: string) =>
  request(app).get(`/admin/support/${accessId}/view${path}`).set('Cookie', member.cookie)
const REASON = 'Le commerçant a appelé. Elle ne trouve plus ses tickets annulés.'

let support: Member
beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
  support = await teamMember('support', 'Kervens Louis')
})
afterAll(() => pool.end())

describe('opening the support view', () => {
  it('opens for one hour with a reason, is written in the journal, and the owner sees it', async () => {
    const open = await post(support, '/admin/businesses/1/support', { reason: REASON })
    expect(open.status).toBe(201)
    const minutes = (Date.parse(open.body.expiresAt) - Date.parse(open.body.openedAt)) / 60_000
    expect(minutes).toBe(60)
    expect((await post(support, '/admin/businesses/1/support', { reason: REASON })).body.id).toBe(open.body.id) // the same visit

    const owner = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
    const seen = await request(app).get('/support-accesses').set('Authorization', `Bearer ${owner}`)
    expect(seen.body.accesses).toMatchObject([{ memberName: 'Kervens Louis', memberRole: 'Support', reason: REASON, closedAt: null }])

    expect((await post(support, `/admin/support/${open.body.id}/close`)).status).toBe(204)
    expect((await view(support, open.body.id, '/store/products')).body.error.code).toBe('support_access_closed')
    const journal = (await pool.query(`SELECT action, summary FROM team_audit WHERE type = 'support' ORDER BY id`)).rows
    expect(journal).toEqual([
      { action: 'support.opened', summary: 'A ouvert la vue support' },
      { action: 'support.closed', summary: 'A fermé la vue support (au bout de 1 min)' },
    ])
  })

  it('needs a reason and a role that helps shops', async () => {
    expect((await post(support, '/admin/businesses/1/support', { reason: 'aide' })).status).toBe(400)
    const billing = await teamMember('billing')
    expect((await post(billing, '/admin/businesses/1/support', { reason: REASON })).status).toBe(403)
  })

  it('closes on its own after the hour', async () => {
    const open = await post(support, '/admin/businesses/1/support', { reason: REASON })
    await pool.query(`UPDATE support_accesses SET opened_at = now() - interval '61 minutes', expires_at = now() - interval '1 minute'`)
    expect((await view(support, open.body.id, '/store/products')).status).toBe(403)
  })
})

describe('inside the support view', () => {
  let accessId = 0
  beforeEach(async () => {
    await addDemoCatalog()
    await installTill(1)
    accessId = (await post(support, '/admin/businesses/1/support', { reason: REASON })).body.id
  })

  it('reads what the owner sees, and never a PIN, a password nor a token', async () => {
    const day = todayInHaiti()
    const paths = [
      '/me',
      '/stores',
      `/reports/summary?from=${day}&to=${day}`,
      `/reports/sales?from=${day}&to=${day}&by=item`,
      `/reports/employees?from=${day}&to=${day}`,
      '/store/tickets',
      '/store/products',
      '/store/products/1',
      '/categories',
      '/modifiers',
      '/employees',
      '/employees/1',
      '/devices',
      '/settings/receipt',
      '/settings/rights',
      '/settings/shifts',
      '/settings/cards',
      '/settings/points',
      '/settings/card-rule',
      '/store/payment-methods',
      '/taxes',
      '/discounts',
      '/store/shifts',
      '/stock/movements',
      '/stock/counts',
      '/stock/transfers',
      '/stock/value',
      '/restaurant',
    ]
    const secrets = (
      await pool.query<{ v: string }>(
        `SELECT pin_hmac AS v FROM employees WHERE pin_hmac IS NOT NULL UNION ALL SELECT password_hash FROM employees WHERE password_hash IS NOT NULL
         UNION ALL SELECT token_hash FROM devices`,
      )
    ).rows.map((r) => r.v)
    expect(secrets.length).toBeGreaterThan(3)
    for (const path of paths) {
      const res = await view(support, accessId, path)
      expect(res.status, path).toBe(200)
      for (const secret of secrets) expect(res.text, path).not.toContain(secret)
      expect(res.text, path).not.toMatch(/"[^"]*(pin|password|token|hash|secret)[^"]*":/i)
    }
    expect((await view(support, accessId, '/store/products')).body.products.length).toBeGreaterThan(3)
  })

  it('writes nothing and exports nothing', async () => {
    const write = await request(app)
      .post(`/admin/support/${accessId}/view/categories`)
      .set({ Cookie: support.cookie, Origin: CONSOLE })
      .send({ name: 'Glaces', color: '#ffcb47' })
    expect(write.status).toBe(403)
    expect(write.body.error.code).toBe('support_read_only')
    expect((await view(support, accessId, '/store/tickets.csv')).status).toBe(404)
    expect((await view(support, accessId, '/customers')).status).toBe(404)
  })

  it('stays inside the business it was opened for', async () => {
    const other = await strangerShop()
    const res = await request(app)
      .get(`/admin/support/${accessId}/view/store/products`)
      .set({ Cookie: support.cookie, 'X-Store-Id': String(other.storeId) })
    expect(res.status).toBe(403)
    const colleague = await teamMember('support', 'Autre')
    expect((await view(colleague, accessId, '/store/products')).status).toBe(403) // someone else's visit
  })
})
