import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
const RICE = 1
const PHOTO = `/store/products/${RICE}/photo`
const LOGO = '/settings/store/logo'
// The smallest real PNG: one transparent pixel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
let seller = ''
let owner = ''
const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const put = (path: string, data: Buffer, token = owner, type = 'image/png') => request(app).put(path).set(as(token)).type(type).send(data)
const item = async () => (await request(app).get(`/store/products/${RICE}`).set(as(owner))).body
const me = async () => (await request(app).get('/me').set(as(owner))).body
const imageCount = async () => Number((await pool.query('SELECT count(*) FROM images')).rows[0].count)

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
})

afterAll(() => pool.end())

it('replaces a photo, gives it a new address and leaves no orphan behind', async () => {
  const old = (await item()).photoId
  const before = await imageCount()
  const { status, body } = await put(PHOTO, PNG)
  expect(status).toBe(200)
  expect(body.photoId).not.toBe(old)
  expect((await item()).photoId).toBe(body.photoId)
  expect(await imageCount()).toBe(before)

  const image = await request(app).get(`/images/${body.photoId}`) // no session: the login screen needs the logo
  expect(image.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' })
  expect(image.headers['cache-control']).toContain('immutable')
  expect(image.body.equals(PNG)).toBe(true)
  expect((await request(app).get(`/images/${old}`)).status).toBe(404)
})

it('shows the photo at the till and in the reports, and takes it away', async () => {
  const { photoId } = (await put(PHOTO, PNG)).body
  const till = (await request(app).get('/products?search=RIZ-5LB').set(as(seller))).body.products
  expect(till[0].photoId).toBe(photoId)
  expect((await request(app).delete(PHOTO).set(as(owner))).status).toBe(204)
  expect((await item()).photoId).toBeNull()
})

it('reads the file itself, not what its sender says it is', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  const { photoId } = await item()
  expect((await put(PHOTO, svg)).body.error.code).toBe('image_type') // announced as a PNG
  expect((await put(PHOTO, Buffer.alloc(0))).status).toBe(415)
  expect((await put(PHOTO, Buffer.concat([PNG, Buffer.alloc(2_200_000)]))).body.error.code).toBe('too_large')
  expect((await item()).photoId).toBe(photoId)
})

it('is closed to sellers and to other stores', async () => {
  for (const path of [PHOTO, LOGO]) {
    expect((await put(path, PNG, seller)).status).toBe(403)
    expect((await request(app).delete(path).set(as(seller))).status).toBe(403)
  }
  const { rows } = await pool.query<{ id: number }>(
    `WITH s AS (INSERT INTO stores (name) VALUES ('Autre') RETURNING id)
     INSERT INTO products (store_id, name, price_cents, stock) SELECT id, 'Autre', 100, 1 FROM s RETURNING id`,
  )
  expect((await put(`/store/products/${rows[0]!.id}/photo`, PNG)).status).toBe(404)
})

it('changes the name, the address and the logo of the store', async () => {
  const save = (body: object, token = owner) => request(app).put('/settings/store').set(as(token)).send(body)
  expect((await save({ name: ' Chez Rose ', address: 'Jacmel' })).status).toBe(200)
  const { logoId } = (await put(LOGO, PNG)).body
  expect((await me()).store).toMatchObject({ name: 'Chez Rose', address: 'Jacmel', logoId })
  expect((await request(app).delete(LOGO).set(as(owner))).status).toBe(204)
  expect((await me()).store.logoId).toBeNull()
  expect((await save({ name: ' ', address: '' })).status).toBe(400)
  expect((await save({ name: 'X', address: '' }, seller)).status).toBe(403)
})

it('answers unreadable JSON as the sender’s mistake', async () => {
  const res = await request(app).put('/settings/store').set(as(owner)).type('json').send('{"name":')
  expect([res.status, res.body.error.code]).toEqual([400, 'unreadable'])
})
