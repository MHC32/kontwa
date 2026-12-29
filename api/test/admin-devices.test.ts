import { createHash, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { payCode, phoneSecret, WINDOW_SECONDS } from '../src/customer-phones.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { CONSOLE, installTill, type Member, resetTeam, teamMember } from './helpers.js'

const app = createApp()
const post = (member: Member, path: string, body: object = {}) => request(app).post(path).set({ Cookie: member.cookie, Origin: CONSOLE }).send(body)

let support: Member
let tillToken = ''
let tillId = 0
let cashId = 0
beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
  support = await teamMember('support', 'Kervens Louis')
  const device = await installTill(1)
  tillId = (await pool.query('SELECT max(id) AS id FROM devices')).rows[0].id
  tillToken = (await request(app).post('/auth/pin').send({ device, pin: DEMO_SELLER_PIN })).body.token
  cashId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
})
afterAll(() => pool.end())

const sale = { clientId: randomUUID(), items: [{ productId: 1, quantity: 1 }], payments: [{ methodId: 0, tenderedCents: 1_000_000 }] }
const sell = (body = sale) =>
  request(app)
    .post('/tickets')
    .set('Authorization', `Bearer ${tillToken}`)
    .send({ ...body, payments: [{ methodId: cashId, tenderedCents: 1_000_000 }] })

describe('tills', () => {
  it('a blocked till is out at its next request, and its sale waiting on it is taken once it is unblocked', async () => {
    const block = await post(support, `/admin/devices/tills/${tillId}/block`, { reason: 'Téléphone déclaré volé par le propriétaire' })
    expect(block.status).toBe(204)
    // A cash sale made without a network three days ago, still on the till.
    const { rows: item } = await pool.query(`SELECT price_cents FROM products WHERE id = 1`)
    const seller = (await pool.query(`SELECT id FROM employees WHERE role = 'seller' ORDER BY id LIMIT 1`)).rows[0].id
    const soldAt = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const waiting = { ...sale, clientId: randomUUID(), offline: { soldAt, employeeId: seller, totalCents: item[0].price_cents } }
    const refused = await sell(waiting)
    expect(refused.status).toBe(401)
    expect(refused.body.error.code).toBe('device_blocked')

    expect(
      (await post(support, `/admin/devices/tills/${tillId}/unblock`, { reason: 'Téléphone retrouvé, confirmé par le propriétaire' })).status,
    ).toBe(204)
    const sent = await sell(waiting)
    expect(sent.status).toBe(201)
    expect((await sell(waiting)).body.id).toBe(sent.body.id) // sent again: the same sale, never two
    expect((await pool.query('SELECT count(*)::int AS n FROM tickets WHERE client_id = $1', [waiting.clientId])).rows[0].n).toBe(1)
  })

  it('the shop is told, the journal keeps the reason, and the owner cannot undo it alone', async () => {
    await post(support, `/admin/devices/tills/${tillId}/block`, { reason: 'Téléphone déclaré volé par le propriétaire' })
    const { rows } = await pool.query(`SELECT text FROM notifications WHERE kind = 'device' ORDER BY id DESC LIMIT 1`)
    expect(rows[0].text).toBe('Kontwa a bloqué la caisse Test : Téléphone déclaré volé par le propriétaire')
    const journal = (await pool.query(`SELECT summary, reason, business_id FROM team_audit WHERE type = 'device'`)).rows
    expect(journal).toEqual([{ summary: 'A bloqué Test', reason: 'Téléphone déclaré volé par le propriétaire', business_id: 1 }])

    const owner = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
    const undo = await request(app).put(`/devices/${tillId}`).set('Authorization', `Bearer ${owner}`).send({ name: 'Test', blocked: false })
    expect(undo.status).toBe(403)
    expect(undo.body.error.code).toBe('blocked_by_kontwa')
    expect((await request(app).put(`/devices/${tillId}`).set('Authorization', `Bearer ${owner}`).send({ name: 'Volé', blocked: true })).status).toBe(
      204,
    )
  })

  it('needs a reason, and a role that may block', async () => {
    expect((await post(support, `/admin/devices/tills/${tillId}/block`, { reason: 'volé' })).status).toBe(400)
    const billing = await teamMember('billing')
    expect((await post(billing, `/admin/devices/tills/${tillId}/block`, { reason: 'Téléphone déclaré volé' })).status).toBe(403)
  })

  it('lists tills and phones, blocked or not', async () => {
    await post(support, `/admin/devices/tills/${tillId}/block`, { reason: 'Téléphone déclaré volé par le propriétaire' })
    const list = (await request(app).get('/admin/devices?blocked=true').set('Cookie', support.cookie)).body.devices
    expect(list).toMatchObject([{ kind: 'till', id: tillId, businessName: 'Boutik Solèy', blocked: true, blockedByKontwa: true }])
    expect(list[0].blockedReason).toBe('Téléphone déclaré volé par le propriétaire')
  })
})

describe('customers’ phones', () => {
  /** A phone linked to the demo shop's first customer, written straight to the tables. */
  async function linkedPhone() {
    const token = randomUUID()
    const hash = createHash('sha256').update(token).digest('hex')
    const { rows } = await pool.query<{ id: number }>('INSERT INTO customer_phones (token_hash) VALUES ($1) RETURNING id', [hash])
    const customer = await pool.query<{ id: number }>(
      `INSERT INTO customers (business_id, number, full_name) VALUES (1, 900, 'Fritz Dorval') RETURNING id`,
    )
    await pool.query('INSERT INTO customer_phone_links (customer_id, phone_id, linked_by) SELECT $1, $2, min(id) FROM employees', [
      customer.rows[0]!.id,
      rows[0]!.id,
    ])
    return { id: rows[0]!.id, token, hash }
  }

  it('a blocked phone can no longer see its points nor pay, even with a code made offline', async () => {
    const phone = await linkedPhone()
    expect((await request(app).get('/customer/me').set('Authorization', `Bearer ${phone.token}`)).status).toBe(200)
    expect((await post(support, `/admin/devices/phones/${phone.id}/block`, { reason: 'Téléphone volé, signalé par Fritz D.' })).status).toBe(204)

    const me = await request(app).get('/customer/me').set('Authorization', `Bearer ${phone.token}`)
    expect(me.status).toBe(403)
    expect(me.body.error.code).toBe('phone_blocked')
    const code = payCode(phone.id, phoneSecret(phone.hash), Math.floor(Date.now() / 1000 / WINDOW_SECONDS), false)
    const tap = await request(app).post('/phone-taps').set('Authorization', `Bearer ${tillToken}`).send({ code })
    expect(tap.status).toBe(403)
    expect(tap.body.error.code).toBe('phone_blocked')

    const list = (await request(app).get('/admin/devices?kind=phone').set('Cookie', support.cookie)).body.devices
    expect(list).toMatchObject([{ kind: 'phone', place: 'Client : Fritz D.', blocked: true, lastSeenAt: null }])
    expect(list[0].linkedAt).toBeTruthy()
    const told = await pool.query(`SELECT text FROM notifications WHERE kind = 'device' ORDER BY id DESC LIMIT 1`)
    expect(told.rows[0].text).toBe('Kontwa a bloqué le téléphone de Fritz D. : Téléphone volé, signalé par Fritz D.')
    expect((await post(support, `/admin/devices/phones/${phone.id}/unblock`, { reason: 'Téléphone retrouvé par Fritz D.' })).status).toBe(204)
    expect((await request(app).get('/customer/me').set('Authorization', `Bearer ${phone.token}`)).status).toBe(200)
  })
})
