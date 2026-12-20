import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_OWNER_PIN, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { pinHmac } from '../src/pin.js'
import { installTill, strangerShop } from './helpers.js'

const app = createApp()
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

let storeId = 0
let ownerToken = ''

let till = ''
const pinLogin = (pin: string, device: string = till) => request(app).post('/auth/pin').send({ device, pin })
const sellerId = async () => (await pool.query<{ id: number }>(`SELECT id FROM employees WHERE role = 'seller'`)).rows[0]!.id

beforeEach(async () => {
  await migrate()
  await seed()
  storeId = (await pool.query<{ id: number }>('SELECT id FROM stores')).rows[0]!.id
  till = await installTill(storeId)
  ownerToken = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
})

afterAll(() => pool.end())

describe('PIN login', () => {
  it('logs a seller in with the store and a 4-digit PIN', async () => {
    const res = await pinLogin(DEMO_SELLER_PIN)
    expect(res.status).toBe(200)
    expect(res.body.employee.role).toBe('seller')
    expect((await request(app).get('/me').set(bearer(res.body.token))).status).toBe(200)
  })

  it('refuses a wrong PIN, and a device nobody installed', async () => {
    expect((await pinLogin('0000')).body.error.code).toBe('invalid_pin')
    const stranger = await pinLogin(DEMO_SELLER_PIN, 'inconnu')
    expect(stranger.status).toBe(403)
    expect(stranger.body.error.code).toBe('device_unknown')
  })

  it('locks the device out after 5 wrong PINs, even for the right PIN', async () => {
    for (let i = 0; i < 5; i++) expect((await pinLogin('0000')).status).toBe(401)
    const res = await pinLogin(DEMO_SELLER_PIN)
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('too_many_attempts')
  })

  it('a successful login clears earlier failures', async () => {
    for (let i = 0; i < 4; i++) await pinLogin('0000')
    expect((await pinLogin(DEMO_SELLER_PIN)).status).toBe(200)
    for (let i = 0; i < 4; i++) await pinLogin('0000')
    expect((await pinLogin(DEMO_SELLER_PIN)).status).toBe(200)
  })
})

describe('roles', () => {
  it('a seller cannot change the receipt, the owner can', async () => {
    const seller = (await pinLogin(DEMO_SELLER_PIN)).body.token
    const body = { footer: 'Mèsi anpil' }
    expect((await request(app).put('/settings/receipt').set(bearer(seller)).send(body)).status).toBe(403)
    expect((await request(app).put('/settings/receipt').set(bearer(ownerToken)).send(body)).status).toBe(200)
  })

  it('a deactivated employee loses access at the next request, token or not', async () => {
    const seller = (await pinLogin(DEMO_SELLER_PIN)).body.token
    await pool.query(`UPDATE employees SET status = 'inactive', pin_hmac = NULL WHERE id = $1`, [await sellerId()])
    expect((await request(app).get('/me').set(bearer(seller))).status).toBe(403)
  })

  it('a demoted manager loses manager rights at the next request', async () => {
    const id = await sellerId()
    await pool.query(`UPDATE employees SET role = 'manager' WHERE id = $1`, [id])
    const token = (await pinLogin(DEMO_SELLER_PIN)).body.token
    const body = { footer: 'x' }
    expect((await request(app).put('/settings/receipt').set(bearer(token)).send(body)).status).toBe(200)
    await pool.query(`UPDATE employees SET role = 'seller' WHERE id = $1`, [id])
    expect((await request(app).put('/settings/receipt').set(bearer(token)).send(body)).status).toBe(403)
  })
})

describe('setting a PIN', () => {
  it('the owner sets a seller PIN, which then works', async () => {
    const res = await request(app)
      .put(`/employees/${await sellerId()}/pin`)
      .set(bearer(ownerToken))
      .send({ pin: '4321' })
    expect(res.status).toBe(204)
    expect((await pinLogin('4321')).status).toBe(200)
    expect((await pinLogin(DEMO_SELLER_PIN)).status).toBe(401)
  })

  it('refuses a PIN already used in the same store', async () => {
    const res = await request(app)
      .put(`/employees/${await sellerId()}/pin`)
      .set(bearer(ownerToken))
      .send({ pin: DEMO_OWNER_PIN })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('pin_taken')
  })

  it('allows the same PIN in another store', async () => {
    const { businessId, storeId: other } = await strangerShop()
    await pool.query(
      `WITH e AS (INSERT INTO employees (business_id, store_id, full_name, pin_hmac) VALUES ($1, $2, 'Autre', $3) RETURNING id)
       INSERT INTO employee_stores (employee_id, store_id) SELECT id, $2 FROM e`,
      [businessId, other, pinHmac(businessId, DEMO_OWNER_PIN)],
    )
    expect((await pinLogin(DEMO_OWNER_PIN)).body.employee.role).toBe('owner')
    expect((await pinLogin(DEMO_OWNER_PIN, await installTill(other))).status).toBe(200)
  })

  it('rejects anything but exactly 4 digits', async () => {
    for (const pin of ['123', '12345', 'abcd']) {
      const res = await request(app)
        .put(`/employees/${await sellerId()}/pin`)
        .set(bearer(ownerToken))
        .send({ pin })
      expect(res.status).toBe(400)
    }
  })

  it('a manager cannot change the owner PIN (it would let them log in as the owner)', async () => {
    const id = await sellerId()
    await pool.query(`UPDATE employees SET role = 'manager' WHERE id = $1`, [id])
    const manager = (await pinLogin(DEMO_SELLER_PIN)).body.token
    const ownerId = (await pool.query<{ id: number }>(`SELECT id FROM employees WHERE role = 'owner'`)).rows[0]!.id
    const res = await request(app).put(`/employees/${ownerId}/pin`).set(bearer(manager)).send({ pin: '9999' })
    expect(res.status).toBe(403)
  })

  it('a seller cannot set PINs', async () => {
    const seller = (await pinLogin(DEMO_SELLER_PIN)).body.token
    const res = await request(app)
      .put(`/employees/${await sellerId()}/pin`)
      .set(bearer(seller))
      .send({ pin: '4321' })
    expect(res.status).toBe(403)
  })
})
