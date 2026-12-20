import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
let plate = 0
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)

const PLATE = {
  name: 'Griot',
  categoryId: null,
  priceCents: 11_000,
  costCents: 4_000,
  soldBy: 'unit',
  sku: null,
  barcode: null,
  trackStock: true,
  lowStockAt: null,
}
const INSIDE = { name: 'TCA', rate: 1000, included: true, byDefault: false, storeIds: [1] }
const ON_TOP = { name: 'Service', rate: 500, included: false, byDefault: false, storeIds: [1] }
const addTax = async (tax: object) => (await call('post', '/taxes', tax)).body.id as number
const tick = (taxIds: number[], id = plate) => call('put', `/store/products/${id}`, { ...PLATE, taxIds })
const sell = (quantity = 1, more: object = {}) =>
  call(
    'post',
    '/tickets',
    { clientId: randomUUID(), items: [{ productId: plate, quantity }], payments: [{ methodId: cashId, tenderedCents: 100_000_000 }], ...more },
    seller,
  )
const refund = (saleId: number, quantity: number) =>
  call('post', `/tickets/${saleId}/refund`, { clientId: randomUUID(), items: [{ productId: plate, quantity }], methodId: cashId })
const taxIdsOf = async (id: number) => (await call('get', `/store/products/${id}`)).body.taxIds as number[]
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date())

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  const { rows } = await pool.query<{ id: number }>(`SELECT id FROM payment_methods WHERE store_id = 1 AND kind = 'cash'`)
  cashId = rows[0]!.id
  await pool.query('UPDATE payment_methods SET rounding_step_cents = NULL WHERE id = $1', [cashId])
  plate = (await call('post', '/store/products', { ...PLATE, stock: 100 })).body.id
})

afterAll(() => pool.end())

it('counts a tax inside the price without changing what the customer pays', async () => {
  await tick([await addTax(INSIDE)])
  const { status, body } = await sell()
  expect(status).toBe(201)
  expect(body).toMatchObject({ totalCents: 11_000, taxes: [{ name: 'TCA', rate: 1000, included: true, cents: 1_000 }] })
})

it('puts an added tax on top, counted on the goods and not on the other tax', async () => {
  await tick([await addTax(INSIDE), await addTax(ON_TOP)])
  const { body } = await sell(2)
  expect(body).toMatchObject({
    totalCents: 23_000, // 220 + 5 % of the 200 of goods
    taxes: [
      { name: 'TCA', cents: 2_000 },
      { name: 'Service', cents: 1_000 },
    ],
  })
  expect(body.items[0]).toMatchObject({ lineTotalCents: 22_000, addedTaxCents: 1_000 })
  const till = (await call('get', '/products', undefined, seller)).body.products.find((p: { id: number }) => p.id === plate)
  expect(till.taxes).toMatchObject([
    { name: 'TCA', rate: 1000, included: true },
    { name: 'Service', rate: 500, included: false },
  ])
})

it('counts the tax after the discount', async () => {
  await tick([await addTax(ON_TOP)])
  const { body: half } = await call('post', '/discounts', { name: 'Moitié', kind: 'percent', value: 5_000 })
  expect((await sell(1, { discountIds: [half.id] })).body).toMatchObject({ totalCents: 5_775, taxes: [{ cents: 275 }] })
})

it('applies only in the shops that collect it', async () => {
  const id = await addTax({ ...ON_TOP, storeIds: [] })
  await tick([id])
  expect((await sell()).body).toMatchObject({ totalCents: 11_000, taxes: [] })
  await call('put', `/taxes/${id}`, ON_TOP)
  expect((await sell()).body.totalCents).toBe(11_550)
})

it('gives back exactly the tax that was paid, in as many refunds as needed', async () => {
  await tick([await addTax({ ...ON_TOP, rate: 333 }), await addTax({ ...INSIDE, rate: 777 })])
  const { body: sale } = await sell(3)
  const parts = [await refund(sale.id, 1), await refund(sale.id, 1), await refund(sale.id, 1)].map((r) => r.body)
  expect(parts.reduce((sum, r) => sum + r.totalCents, 0)).toBe(sale.totalCents)
  for (const name of ['TCA', 'Service']) {
    const cents = (ticket: { taxes: Array<{ name: string; cents: number }> }) => ticket.taxes.find((t) => t.name === name)!.cents
    expect(parts.reduce((sum, r) => sum + cents(r), 0)).toBe(cents(sale))
  }
  expect((await refund(sale.id, 1)).status).toBe(422)
})

it('keeps the taxes out of the sales and of the profit', async () => {
  const period = `from=${today}&to=${today}`
  const before = (await call('get', `/reports/summary?${period}`)).body.current
  await tick([await addTax(INSIDE), await addTax(ON_TOP)])
  await sell()
  const { current } = (await call('get', `/reports/summary?${period}`)).body
  expect(current.netCents - before.netCents).toBe(11_000) // without the 5 on top
  expect(current.profitCents - before.profitCents).toBe(6_000) // 110 − 10 of tax − 40 of cost
  expect(current.taxCents - before.taxCents).toBe(1_500)
  const row = (await call('get', `/reports/sales?by=item&${period}`)).body.rows.find((r: { key: number }) => r.key === plate)
  expect(row).toMatchObject({ netCents: 11_000, profitCents: 6_000, taxCents: 1_500 })
  expect(row).not.toHaveProperty('owedCents')
})

it('never rewrites an old receipt', async () => {
  const id = await addTax(ON_TOP)
  await tick([id])
  const { body: sale } = await sell()
  await call('put', `/taxes/${id}`, { ...ON_TOP, name: 'Autre', rate: 2_000 })
  expect((await call('delete', `/taxes/${id}`)).status).toBe(204)
  expect((await call('get', `/tickets/${sale.id}`)).body.taxes).toEqual([{ name: 'Service', rate: 500, included: false, cents: 550 }])
  expect((await refund(sale.id, 1)).body.totalCents).toBe(11_550)
  expect((await sell()).body.totalCents).toBe(11_000)
  expect((await call('get', '/taxes')).body.taxes).toEqual([])
})

it('is ticked on new items by default, on every item on demand, and alike on every version', async () => {
  const usual = await addTax({ ...INSIDE, byDefault: true })
  const { body: fresh } = await call('post', '/store/products', { ...PLATE, name: 'Pikliz', stock: 0 })
  expect(await taxIdsOf(fresh.id)).toEqual([usual])
  expect(await taxIdsOf(plate)).toEqual([])
  await call('put', `/store/products/${fresh.id}`, { ...PLATE, name: 'Pikliz' }) // says nothing of the taxes: no change
  expect(await taxIdsOf(fresh.id)).toEqual([usual])

  const extra = await addTax({ ...ON_TOP, everyItem: true })
  expect(await taxIdsOf(plate)).toEqual([extra])

  const { body: family } = await call('post', `/store/products/${plate}/family`, { options: ['Taille'], optionValues: ['S'] })
  const version = { optionValues: ['M'], priceCents: 12_000, costCents: null, sku: null, barcode: null, lowStockAt: null, stock: 0 }
  const { body: added } = await call('post', `/store/families/${family.id}/variants`, { variants: [version] })
  expect(await taxIdsOf(added.ids[0])).toEqual([extra]) // like S, without the usual one
})

it('belongs to the owner, and to one business', async () => {
  const id = await addTax(INSIDE)
  expect((await call('post', '/taxes', INSIDE, seller)).status).toBe(403)
  expect((await call('get', '/taxes', undefined, seller)).status).toBe(403)
  expect((await call('post', '/taxes', { ...INSIDE, name: 'tca' })).body.error.code).toBe('tax_exists')
  for (const rate of [0, 10_001, 1.5]) expect((await call('post', '/taxes', { ...INSIDE, name: 'X', rate })).status).toBe(400)

  const other = await strangerShop()
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO taxes (business_id, name, rate, included) VALUES ($1, 'Leur taxe', 100, true) RETURNING id`,
    [other.businessId],
  )
  const theirs = rows[0]!.id
  expect((await call('put', `/taxes/${theirs}`, INSIDE)).status).toBe(404)
  expect((await call('delete', `/taxes/${theirs}`)).status).toBe(404)
  expect((await tick([theirs])).body.error.code).toBe('tax_not_found')
  await call('put', `/taxes/${id}`, { ...INSIDE, storeIds: [1, other.storeId] })
  expect((await call('get', '/taxes')).body.taxes).toMatchObject([{ id, storeIds: [1] }])
})

it('follows into a new shop, with the texts of the receipt', async () => {
  const id = await addTax(INSIDE)
  const receipt = { header: 'Byenveni', footer: 'Mèsi', language: 'ht', taxNumber: '000-123-456-7' }
  expect((await call('put', '/settings/receipt', receipt)).body).toEqual(receipt)
  await call('put', '/settings/store', { name: 'Boutik Solèy', address: 'Delmas', phone: '+509 3700 0000' })
  expect((await call('get', '/settings/receipt', undefined, seller)).body).toEqual({ ...receipt, address: 'Delmas', phone: '+509 3700 0000' })
  expect((await call('get', '/me')).body.store.phone).toBe('+509 3700 0000')
  expect((await call('put', '/settings/receipt', { ...receipt, language: 'en' })).status).toBe(400)

  const { body: shop } = await call('post', '/stores', { name: 'Jacmel', address: '' })
  expect((await call('get', '/taxes')).body.taxes).toMatchObject([{ id, storeIds: [1, shop.id] }])
  const { rows } = await pool.query('SELECT receipt_header, receipt_language, tax_number FROM stores WHERE id = $1', [shop.id])
  expect(rows).toEqual([{ receipt_header: 'Byenveni', receipt_language: 'ht', tax_number: '000-123-456-7' }])
})
