import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { payCode, readPhone, WINDOW_SECONDS } from '../src/customer-phones.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { pushToCustomer } from '../src/push.js'
import { strangerShop } from './helpers.js'

const app = createApp()
let owner = ''
let seller = ''
let customerId = 0
let cardId = 0
let cardToken = ''

const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token?: string, body?: object) => {
  const req = request(app)[method](path)
  if (token) req.set('Authorization', `Bearer ${token}`)
  return body ? req.send(body) : req
}
const newCode = async (id = customerId) => (await call('post', `/customers/${id}/phone-link`, owner)).body.code as string
type Phone = { phoneId: number; token: string; secret: string }
const link = async (token?: string) => (await call('post', '/customer/link', token, { code: await newCode() })).body as Phone
const windowNow = () => Math.floor(Date.now() / 1000 / WINDOW_SECONDS)
const codeOf = (p: Phone, window = windowNow(), points = false) => payCode(p.phoneId, p.secret, window, points)
const tap = (code: string, token = seller) => call('post', '/phone-taps', token, { code })

// The Android app (mobile/test/pay-code.test.ts) and the web space (back-office/src/client/client.test.tsx) check the same values:
// three copies of one signature, kept equal by these lines.
it('signs the fixed values the phone and the web space check', () => {
  const secret = 'a-secret-only-for-this-test'
  expect(payCode(42, secret, 0, true)).toBe('KW1.42.1.p_YWePLKpk76PIJZfKM3d1')
  expect(payCode(42, secret, 1, true)).toBe('KW1.42.1.fJcYFe3oOxIEHiBrBkRK7m')
  expect(payCode(42, secret, 59000000, true)).toBe('KW1.42.1.T27Fp3CB54GYKuggArBfHH')
})
const methodId = async (kind: string) => (await pool.query('SELECT id FROM payment_methods WHERE kind = $1 AND store_id = 1', [kind])).rows[0].id
// Oil: 450 HTG, under the amount that asks for a PIN.
const pay = async (cardToken: string) =>
  call('post', '/tickets', seller, {
    clientId: randomUUID(),
    items: [{ productId: 2, quantity: 1 }],
    payments: [{ methodId: await methodId('store_card'), amountCents: 45_000, cardToken }],
  })

beforeEach(async () => {
  await migrate()
  await seed()
  await pool.query('DELETE FROM attempts')
  owner = await login(DEMO_OWNER_EMAIL)
  seller = await login(DEMO_EMAIL)
  const card = (await call('post', '/store-cards', owner, { holderName: 'Marie Démo', pin: '4321' })).body
  customerId = card.customerId
  cardId = card.id
  cardToken = card.token
  await call('post', `/store-cards/${cardId}/top-ups`, owner, { clientId: randomUUID(), amountCents: 200_000, methodId: await methodId('cash') })
})
afterAll(() => pool.end())

it('a phone linked by the shop pays once with its code, and sees the purchase and the points', async () => {
  const linkedAt = async () => (await call('get', `/customers/${customerId}`, owner)).body.phoneLinkedAt
  expect(await linkedAt()).toBeNull()
  const phone = await link()
  expect(await linkedAt()).not.toBeNull()
  const code = codeOf(phone, windowNow(), true)
  const read = await tap(code)
  expect(read.body).toMatchObject({ customerId, holderName: 'Marie Démo', id: cardId, balanceCents: 200_000, usePoints: true })
  expect((await tap(code)).body.error.code).toBe('phone_code_used') // photographed over the shoulder

  const sale = await pay(read.body.token)
  expect(sale.status).toBe(201)
  expect((await pay(read.body.token)).body.error.code).toBe('phone_code_used') // read once, sold once

  const me = (await call('get', '/customer/me', phone.token)).body
  expect(me.shops).toMatchObject([{ customerId, fullName: 'Marie Démo', balanceCents: 155_000, design: 'soley' }])
  const bought = (await call('get', '/customer/purchases', phone.token)).body
  expect(bought.purchases).toMatchObject([{ id: sale.body.id, kind: 'sale', totalCents: 45_000 }])
  expect(bought.purchases[0].points).toBe(me.shops[0].points)
  expect(bought.month).toEqual({ totalCents: 45_000, pointsEarned: me.shops[0].points })
})

it('accepts a clock a little wrong, not an old code nor one that was changed', async () => {
  const phone = await link()
  const till = { businessId: 1, storeId: 1 }
  const now = Date.now()
  const w = Math.floor(now / 1000 / WINDOW_SECONDS)
  await expect(readPhone(codeOf(phone, w - 2), till, now)).rejects.toMatchObject({ code: 'phone_code_used' })
  await expect(readPhone(codeOf(phone, w + 2), till, now)).rejects.toMatchObject({ code: 'phone_code_used' })
  // Saying yes to the points in place of the customer breaks the signature.
  await expect(readPhone(codeOf(phone, w).replace('.0.', '.1.'), till, now)).rejects.toMatchObject({ code: 'phone_code_used' })
  await expect(readPhone('KW1.999.0.aaaaaaaaaaaaaaaaaaaaaa', till, now)).rejects.toMatchObject({ code: 'phone_code_unknown' })
  await readPhone(codeOf(phone, w - 1), till, now)
  await readPhone(codeOf(phone, w + 1), till, now)
  // Time never goes back: the window in between was not used, and no longer can be.
  await expect(readPhone(codeOf(phone, w), till, now)).rejects.toMatchObject({ code: 'phone_code_used' })
})

it('pays nothing in a shop it is not linked to, and opens nothing of a till', async () => {
  const phone = await link()
  const other = await strangerShop()
  await expect(readPhone(codeOf(phone), other)).rejects.toMatchObject({ code: 'phone_not_linked' })
  expect((await call('get', '/products', phone.token)).status).toBe(401)
  expect((await call('get', '/customer/me', owner)).status).toBe(401)
})

it('a link code works once, for fifteen minutes, and the till gives one only with the customer read at the counter', async () => {
  const atTill = (id: number, body?: object) => call('post', `/customers/${id}/phone-link`, seller, body)
  expect((await atTill(customerId)).body.error.code).toBe('buyer_not_present')
  const other = (await call('post', '/customers', seller, { fullName: 'Paul Essai' })).body.id
  expect((await atTill(other, { customerToken: cardToken })).body.error.code).toBe('buyer_not_present') // her card, his phone
  expect((await atTill(customerId, { customerToken: cardToken })).status).toBe(201)
  const code = await newCode()
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/)
  // Typed as people type.
  expect((await call('post', '/customer/link', undefined, { code: `${code.slice(0, 4).toLowerCase()} ${code.slice(4)}` })).status).toBe(201)
  expect((await call('post', '/customer/link', undefined, { code })).body.error.code).toBe('link_code_invalid')

  const late = await newCode()
  await pool.query(`UPDATE phone_link_codes SET expires_at = now() - interval '1 second'`)
  expect((await call('post', '/customer/link', undefined, { code: late })).status).toBe(404)
  for (let i = 0; i < 8; i++) await call('post', '/customer/link', undefined, { code: 'AAAAAAAA' })
  expect((await call('post', '/customer/link', undefined, { code: await newCode() })).status).toBe(429)
})

it('a new phone cuts the old one off, which is told; the same phone can hold several shops', async () => {
  const lost = await link()
  await call('put', '/customer/push-token', lost.token, { token: 'lost-phone-token-000000' })
  const told: string[] = []
  const send = async (token: string) => {
    told.push(token)
    return 'sent' as const
  }
  const kept = await link()
  await pushToCustomer(JSON.stringify({ customerId, phoneId: lost.phoneId, tag: 'link', text: 'x' }), send)
  await pushToCustomer(JSON.stringify({ customerId, tag: 'A-1', text: 'x' }), send) // the new one asked for nothing
  expect(told).toEqual(['lost-phone-token-000000'])
  expect((await tap(codeOf(lost))).body.error.code).toBe('phone_not_linked')

  // Another business, added to the phone already in the pocket.
  const other = await strangerShop('Kafe Lanmè')
  const { rows } = await pool.query(
    `INSERT INTO customers (business_id, number, full_name, created_by) SELECT $1, 1, 'Marie D.', min(id) FROM employees RETURNING id`,
    [other.businessId],
  )
  const { hashToken } = await import('../src/auth.js')
  await pool.query(
    `INSERT INTO phone_link_codes (customer_id, code_hash, created_by, expires_at) SELECT $1, $2, min(id), now() + interval '1 minute' FROM employees`,
    [rows[0].id, hashToken('KAFEKAFE')],
  )
  const added = await call('post', '/customer/link', kept.token, { code: 'KAFEKAFE' })
  expect(added.body).toMatchObject({ phoneId: kept.phoneId, token: null, secret: kept.secret })
  expect((await call('get', '/customer/me', kept.token)).body.shops.map((s: { businessName: string }) => s.businessName)).toContain('Kafe Lanmè')

  await call('delete', '/customer/phone', kept.token)
  expect((await call('get', '/customer/me', kept.token)).status).toBe(401)
})
