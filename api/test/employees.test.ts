import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_OWNER_PIN, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { installTill, strangerShop } from './helpers.js'

const app = createApp()
const SELLER = 1
const OWNER = 2
const PASSWORD = 'un-mot-de-passe'
let owner = ''
let seller = ''
let manager = ''
let managerId = 0
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const signIn = (identifier: string, password = DEMO_PASSWORD) => request(app).post('/auth/login').send({ identifier, password })
const atTill = async (pin: string) =>
  request(app)
    .post('/auth/pin')
    .send({ device: await installTill(1), pin })
const origin = config.allowedOrigins[0]!
const openSession = async (identifier: string, password = PASSWORD) =>
  (await request(app).post('/auth/session').send({ identifier, password })).headers['set-cookie']![0]!.split(';')[0]!

const PERSON = { fullName: 'Rose Essai', role: 'seller', email: null as string | null, phone: null as string | null, commissionRate: 2.5 }
const MANAGER = { ...PERSON, fullName: 'Max Essai', role: 'manager', email: 'max@kontwa.app', password: PASSWORD }
const create = (over: object = {}, token = owner) =>
  request(app)
    .post('/employees')
    .set(as(token))
    .send({ ...PERSON, pin: null, ...over })
const update = (id: number, over: object = {}, token = owner) =>
  request(app)
    .put(`/employees/${id}`)
    .set(as(token))
    .send({ ...PERSON, ...over })
const get = (id: number, token = owner) => request(app).get(`/employees/${id}`).set(as(token))
const put = (id: number, what: 'pin' | 'password' | 'active', body: object, token = owner) =>
  request(app).put(`/employees/${id}/${what}`).set(as(token)).send(body)

beforeEach(async () => {
  await migrate()
  await seed()
  owner = (await signIn(DEMO_OWNER_EMAIL)).body.token
  seller = (await signIn(DEMO_EMAIL)).body.token
  managerId = (await create(MANAGER)).body.id
  manager = (await signIn(MANAGER.email, PASSWORD)).body.token
})

afterAll(() => pool.end())

describe('who may do what', () => {
  it('refuses a seller everywhere', async () => {
    const answers = [
      await get(SELLER, seller),
      await create({}, seller),
      await update(SELLER, {}, seller),
      await put(SELLER, 'password', { password: PASSWORD }, seller),
      await put(SELLER, 'active', { active: false }, seller),
    ]
    expect(answers.map((res) => res.status)).toEqual([403, 403, 403, 403, 403])
  })

  it('a manager handles sellers, never an equal or the owner, and cannot create one', async () => {
    const peer = (await create({ ...MANAGER, email: 'pair@kontwa.app' })).body.id
    expect((await create({}, manager)).status).toBe(201)
    expect((await update(SELLER, {}, manager)).status).toBe(200)
    expect((await create({ ...MANAGER, email: 'autre@kontwa.app' }, manager)).status).toBe(403)
    expect((await update(SELLER, { ...MANAGER, email: 'autre@kontwa.app' }, manager)).status).toBe(403)
    expect((await update(managerId, { ...MANAGER, commissionRate: 100 }, manager)).status).toBe(403) // her own commission
    for (const id of [OWNER, peer]) {
      expect((await update(id, {}, manager)).status).toBe(403)
      expect((await put(id, 'password', { password: PASSWORD }, manager)).status).toBe(403)
      expect((await put(id, 'active', { active: false }, manager)).status).toBe(403)
    }
  })

  it('never makes a second owner, and the owner cannot lock herself out', async () => {
    expect((await create({ ...MANAGER, role: 'owner', email: 'autre@kontwa.app' })).status).toBe(403)
    expect((await update(managerId, { ...MANAGER, role: 'owner' })).status).toBe(403)
    expect((await update(OWNER, { ...MANAGER, email: DEMO_OWNER_EMAIL })).body.error.code).toBe('own_role')
    expect((await put(OWNER, 'active', { active: false })).body.error.code).toBe('own_account')
    expect((await update(OWNER, { role: 'owner', email: DEMO_OWNER_EMAIL, fullName: 'Nouveau nom' })).status).toBe(200)
  })

  it('never reaches another store', async () => {
    const other = await strangerShop()
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO employees (business_id, store_id, full_name) VALUES ($1, $2, 'Autre') RETURNING id`,
      [other.businessId, other.storeId],
    )
    const { id } = rows[0]!
    const answers = [
      await get(id),
      await update(id),
      await put(id, 'pin', { pin: '7777' }),
      await put(id, 'password', { password: PASSWORD }),
      await put(id, 'active', { active: false }),
    ]
    expect(answers.map((res) => res.status)).toEqual([404, 404, 404, 404, 404])
  })

  it('shows no secret, and no colleague’s commission', async () => {
    const own = (await get(managerId, manager)).body
    expect(own).toEqual({
      storeIds: [1],
      id: managerId,
      fullName: 'Max Essai',
      role: 'manager',
      status: 'active',
      email: 'max@kontwa.app',
      phone: null,
      commissionRate: 2.5,
      hasPin: false,
      hasPassword: true,
      editable: false,
    })
    expect((await get(OWNER, manager)).body.commissionRate).toBeNull()
    const team = (await request(app).get('/employees').set(as(manager))).body.employees
    expect(team[0]).toEqual({
      id: managerId,
      fullName: 'Max Essai',
      role: 'manager',
      status: 'active',
      hasPin: false,
      commissionRate: 2.5,
      storeIds: [1],
    })
    expect(team.find((e: { id: number }) => e.id === OWNER).commissionRate).toBeNull()
  })
})

describe('creating and editing', () => {
  it('a seller needs a name and a PIN only', async () => {
    const { id } = (await create({ pin: '4321' })).body
    const res = await atTill('4321')
    expect(res.body.employee).toEqual({ id, fullName: 'Rose Essai', role: 'seller', rights: ['cash'] })
  })

  it('a manager needs a contact and a password', async () => {
    expect((await create({ ...MANAGER, email: null })).body.error.code).toBe('contact_required')
    expect((await create({ ...MANAGER, email: 'x@kontwa.app', password: null })).body.error.code).toBe('password_required')
    expect((await create({ ...MANAGER, email: 'x@kontwa.app', password: 'court' })).status).toBe(400)
  })

  it('refuses a contact or a PIN already used, whatever the case or the spacing', async () => {
    expect((await create({ email: 'MAX@Kontwa.app' })).body.error.code).toBe('email_taken')
    expect((await create({ phone: '0000-0001' })).body.error.code).toBe('phone_taken')
    expect((await create({ pin: DEMO_OWNER_PIN })).body.error.code).toBe('pin_taken')
  })

  it('stores a phone in one form and accepts any at the login', async () => {
    const { id } = (await create({ ...MANAGER, email: null, phone: '3700 00-11' })).body
    expect((await get(id)).body.phone).toBe('+50937000011')
    for (const typed of ['37000011', '509 3700 0011', '+50937000011']) expect((await signIn(typed, PASSWORD)).status).toBe(200)
  })

  it('promotes a seller with a password, and forgets it on the way back', async () => {
    const { id } = (await create({ email: 'rose@kontwa.app' })).body
    const asManager = { role: 'manager', email: 'rose@kontwa.app' }
    expect((await update(id, asManager)).body.error.code).toBe('password_required')
    expect((await update(id, { ...asManager, password: PASSWORD })).status).toBe(200)
    const cookie = await openSession('rose@kontwa.app')
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(200)

    expect((await update(id, { email: 'rose@kontwa.app' })).status).toBe(200)
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401)
    expect((await signIn('rose@kontwa.app', PASSWORD)).status).toBe(401)
    expect((await update(id, asManager)).body.error.code).toBe('password_required')
  })

  it('an ordinary edit keeps the password', async () => {
    expect((await update(SELLER, { email: DEMO_EMAIL, fullName: 'Autre nom' })).status).toBe(200)
    expect((await signIn(DEMO_EMAIL)).status).toBe(200)
    // A password slipped into the form of a manager is ignored: changing it has its own route.
    expect((await update(managerId, { ...MANAGER, password: 'autre-mot-de-passe' })).status).toBe(200)
    expect((await signIn(MANAGER.email, PASSWORD)).status).toBe(200)
  })
})

describe('PIN and password', () => {
  it('limits guessing which PINs are taken', async () => {
    for (let i = 0; i < 5; i++) expect((await put(SELLER, 'pin', { pin: DEMO_OWNER_PIN }, manager)).status).toBe(409)
    expect((await put(SELLER, 'pin', { pin: '8642' }, manager)).status).toBe(429)
    expect((await create({ pin: '8642' }, manager)).status).toBe(429)
    expect((await put(SELLER, 'pin', { pin: '8642' })).status).toBe(204) // the owner is not slowed down
    expect((await atTill('8642')).status).toBe(200)
  })

  it('changing your own password needs the current one and signs out your other browsers', async () => {
    const here = await openSession(MANAGER.email)
    const elsewhere = await openSession(MANAGER.email)
    const change = (body: object) => request(app).put(`/employees/${managerId}/password`).set('Cookie', here).set('Origin', origin).send(body)
    expect((await change({ password: 'nouveau-mot' })).body.error.code).toBe('wrong_password')
    expect((await change({ password: 'nouveau-mot', currentPassword: PASSWORD })).status).toBe(204)
    expect((await request(app).get('/me').set('Cookie', here)).status).toBe(200)
    expect((await request(app).get('/me').set('Cookie', elsewhere)).status).toBe(401)
    expect((await signIn(MANAGER.email, 'nouveau-mot')).status).toBe(200)
  })

  it('the owner resets a manager password; a seller has none', async () => {
    const cookie = await openSession(MANAGER.email)
    expect((await put(managerId, 'password', { password: 'nouveau-mot' })).status).toBe(204)
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401)
    expect((await put(SELLER, 'password', { password: 'nouveau-mot' })).body.error.code).toBe('pin_only')
  })
})

describe('deactivating', () => {
  it('ends every access at once and frees the PIN', async () => {
    expect((await put(SELLER, 'active', { active: false })).status).toBe(204)
    expect((await request(app).get('/me').set(as(seller))).status).toBe(403)
    expect((await atTill(DEMO_SELLER_PIN)).status).toBe(401)
    expect((await create({ pin: DEMO_SELLER_PIN })).status).toBe(201)
  })

  it('a deactivated account gets a PIN only once it is back', async () => {
    await put(SELLER, 'active', { active: false })
    expect((await put(SELLER, 'pin', { pin: '8642' })).body.error.code).toBe('inactive')
    expect((await put(SELLER, 'active', { active: true })).status).toBe(204)
    expect((await get(SELLER)).body).toMatchObject({ status: 'active', hasPin: false })
    expect((await put(SELLER, 'pin', { pin: '8642' })).status).toBe(204)
  })

  it('closes the back-office sessions, which do not come back with the account', async () => {
    const cookie = await openSession(MANAGER.email)
    await put(managerId, 'active', { active: false })
    await put(managerId, 'active', { active: true })
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401)
  })
})
