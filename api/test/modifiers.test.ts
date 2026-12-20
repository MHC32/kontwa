import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { strangerShop } from './helpers.js'

type Group = {
  id: number
  name: string
  required: boolean
  multiple: boolean
  itemCount: number
  options: Array<{ id: number; name: string; priceCents: number }>
}
const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, token = owner) =>
  request(app)
    [method](path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)

const EXTRAS = {
  name: 'Suppléments',
  required: false,
  multiple: true,
  options: [
    { name: 'Fromage', priceCents: 10_000 },
    { name: 'Jambon', priceCents: 15_000 },
  ],
}
const COOKING = {
  name: 'Cuisson',
  required: true,
  multiple: false,
  options: [
    { name: 'Saignant', priceCents: 0 },
    { name: 'Bien cuit', priceCents: 0 },
  ],
}
const PLATE = {
  name: 'Griot',
  categoryId: null,
  priceCents: 50_000,
  costCents: 20_000,
  soldBy: 'unit',
  sku: null,
  barcode: null,
  trackStock: true,
  lowStockAt: null,
}
const groups = async (token = seller) => (await call('get', '/modifiers', undefined, token)).body.modifiers as Group[]
const option = async (name: string) => (await groups()).flatMap((g) => g.options).find((o) => o.name === name)!.id
const sell = (items: object[], clientId: string = randomUUID(), discountId?: number) =>
  call(
    'post',
    '/tickets',
    { clientId, items, payments: [{ methodId: cashId, tenderedCents: 100_000_000 }], ...(discountId && { discountIds: [discountId] }) },
    seller,
  )

let plate = 0
let extras = 0
let cooking = 0
beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  cashId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
  extras = (await call('post', '/modifiers', EXTRAS)).body.id
  cooking = (await call('post', '/modifiers', COOKING)).body.id
  plate = (await call('post', '/store/products', { ...PLATE, stock: 20, modifierIds: [extras, cooking] })).body.id
})
afterAll(() => pool.end())

it('adds the price of the extras, and prints what was chosen', async () => {
  const [rare, cheese, ham] = [await option('Saignant'), await option('Fromage'), await option('Jambon')]
  const sale = await sell([
    { productId: plate, quantity: 2, optionIds: [rare, cheese, ham] },
    { productId: plate, quantity: 1, optionIds: [rare] },
  ])
  expect(sale.status).toBe(201)
  expect(sale.body.totalCents).toBe(2 * 75_000 + 50_000)
  expect(sale.body.items).toMatchObject([
    {
      quantity: 2,
      unitPriceCents: 75_000,
      options: [{ name: 'Fromage' }, { name: 'Jambon', priceCents: 15_000 }, { name: 'Saignant', priceCents: 0 }],
    },
    { quantity: 1, unitPriceCents: 50_000, options: [{ name: 'Saignant' }] },
  ])
  const till = (await call('get', '/products?search=griot', undefined, seller)).body.products
  expect(till).toMatchObject([{ stock: 17, modifierIds: [extras, cooking] }])
})

it('refuses a forgotten choice, two answers to one question, and an option from elsewhere', async () => {
  const [rare, done, cheese] = [await option('Saignant'), await option('Bien cuit'), await option('Fromage')]
  const codes = [
    await sell([{ productId: plate, quantity: 1 }]),
    await sell([{ productId: plate, quantity: 1, optionIds: [rare, done] }]),
    await sell([{ productId: 1, quantity: 1, optionIds: [cheese] }]),
    await sell([{ productId: plate, quantity: 1, optionIds: [rare, 9999] }]),
    await sell([
      { productId: plate, quantity: 1, optionIds: [rare, cheese] },
      { productId: plate, quantity: 1, optionIds: [cheese, rare] },
    ]),
  ].map((r) => r.body.error?.code)
  expect(codes).toEqual(['option_required', 'one_option_only', 'option_not_found', 'option_not_found', 'invalid_input'])
  expect((await pool.query(`SELECT 1 FROM tickets`)).rowCount).toBe(0)
})

it('recognises a resent sale by its extras too', async () => {
  const [rare, done] = [await option('Saignant'), await option('Bien cuit')]
  const clientId = randomUUID()
  const first = await sell([{ productId: plate, quantity: 1, optionIds: [rare] }], clientId)
  const again = await sell([{ productId: plate, quantity: 1, optionIds: [rare] }], clientId)
  expect([again.status, again.body.id]).toEqual([200, first.body.id])
  expect((await sell([{ productId: plate, quantity: 1, optionIds: [done] }], clientId)).body.error.code).toBe('client_id_reused')
})

it('pays back the right line, to the cent, even under a discount', async () => {
  const [rare, cheese] = [await option('Saignant'), await option('Fromage')]
  const discount = (await call('post', '/discounts', { name: 'Ami', kind: 'percent', value: 1000 })).body.id
  const sale = (
    await sell(
      [
        { productId: plate, quantity: 1, optionIds: [rare, cheese] },
        { productId: plate, quantity: 2, optionIds: [rare] },
      ],
      randomUUID(),
      discount,
    )
  ).body
  expect(sale.totalCents).toBe(144_000)
  const refund = (items: object[], clientId: string = randomUUID()) => call('post', `/tickets/${sale.id}/refund`, { clientId, items })
  expect((await refund([{ productId: plate, quantity: 1 }])).body.error.code).toBe('line_required')
  const [withCheese, plain] = sale.items
  const clientId = randomUUID()
  const back = await refund([{ productId: plate, lineId: withCheese.lineId, quantity: 1 }], clientId)
  expect(back.body).toMatchObject({
    totalCents: 54_000,
    items: [{ saleLineId: withCheese.lineId, options: [{ name: 'Fromage' }, { name: 'Saignant' }] }],
  })
  expect((await refund([{ productId: plate, lineId: withCheese.lineId, quantity: 1 }], clientId)).status).toBe(200) // resent
  expect((await refund([{ productId: plate, lineId: plain.lineId, quantity: 1 }], clientId)).body.error.code).toBe('client_id_reused')
  expect((await refund([{ productId: plate, lineId: withCheese.lineId, quantity: 1 }])).body.error.code).toBe('refund_exceeds_sale')
  const twice = [
    { productId: plate, quantity: 1, lineId: plain.lineId },
    { productId: plate, quantity: 1, lineId: plain.lineId },
  ]
  expect((await refund(twice)).status).toBe(400)
  const seen = (await call('get', `/tickets/${sale.id}`)).body.items
  expect(seen.map((i: { refundable: number; refundedCents: number }) => [i.refundable, i.refundedCents])).toEqual([
    [0, 54_000],
    [2, 0],
  ])
  expect((await refund([{ productId: plate, lineId: plain.lineId, quantity: 2 }])).body.totalCents).toBe(90_000)
})

it('changes the extras without touching the receipts', async () => {
  const [rare, cheese] = [await option('Saignant'), await option('Fromage')]
  const sale = (await sell([{ productId: plate, quantity: 1, optionIds: [rare, cheese] }])).body
  const options = [
    { name: 'Avocat', priceCents: 12_000 },
    { id: cheese, name: 'Fromage fondu', priceCents: 11_000 },
  ]
  expect((await call('put', `/modifiers/${extras}`, { ...EXTRAS, options })).status).toBe(200)
  const now = (await groups()).find((g) => g.id === extras)!
  expect(now).toMatchObject({ itemCount: 1, options: [{ name: 'Avocat' }, { id: cheese, name: 'Fromage fondu', priceCents: 11_000 }] })
  const ghost = [{ id: 9999, name: 'Rien', priceCents: 0 }]
  expect((await call('put', `/modifiers/${extras}`, { ...EXTRAS, options: ghost })).body.error.code).toBe('option_gone')
  expect((await groups()).find((g) => g.id === extras)!.options).toHaveLength(2) // nothing half saved
  expect((await call('delete', `/modifiers/${extras}`)).status).toBe(204)
  const read = (await call('get', `/tickets/${sale.id}`)).body.items[0]
  expect(read.options).toMatchObject([{ name: 'Fromage', priceCents: 10_000 }, { name: 'Saignant' }])
  expect((await call('get', `/store/products/${plate}`)).body.modifierIds).toEqual([cooking])
})

it('asks the same questions for every version of an item, even one added later', async () => {
  const version = (size: string) => ({
    optionValues: [size],
    priceCents: 40_000,
    costCents: null,
    sku: null,
    barcode: null,
    lowStockAt: null,
    stock: 1,
  })
  const family = { name: 'Pizza', categoryId: null, soldBy: 'unit', trackStock: true, options: ['Taille'] }
  const id = (await call('post', '/store/families', { ...family, variants: [version('M'), version('L')] })).body.id
  const list = async () =>
    (await call('get', `/products?familyId=${id}`, undefined, seller)).body.products as Array<{ id: number; modifierIds: number[] }>
  const [medium] = await list()
  expect((await call('put', `/store/products/${medium!.id}`, { ...PLATE, modifierIds: [extras] })).status).toBe(200)
  await call('post', `/store/families/${id}/variants`, { variants: [version('XL')] })
  expect((await list()).map((p) => p.modifierIds)).toEqual([[extras], [extras], [extras]])
})

it('is written by managers, in their own business, with distinct names', async () => {
  expect((await call('post', '/modifiers', { ...EXTRAS, name: 'Autre' }, seller)).status).toBe(403)
  expect((await call('post', '/modifiers', { ...EXTRAS, name: 'SUPPLÉMENTS' })).body.error.code).toBe('modifier_exists')
  expect((await call('post', '/modifiers', { ...EXTRAS, name: 'Vide', options: [] })).status).toBe(400)
  const { businessId } = await strangerShop()
  await pool.query('UPDATE modifier_groups SET business_id = $1 WHERE id = $2', [businessId, extras])
  expect((await groups()).map((g) => g.name)).toEqual(['Cuisson'])
  expect((await call('put', `/modifiers/${extras}`, EXTRAS)).status).toBe(404)
  expect((await call('delete', `/modifiers/${extras}`)).status).toBe(404)
  const taking = await call('post', '/store/products', { ...PLATE, name: 'X', stock: 0, modifierIds: [extras] })
  expect(taking.body.error.code).toBe('modifier_not_found')
  expect((await call('post', '/store/products', { ...PLATE, name: 'X', stock: 0, soldBy: 'weight', modifierIds: [cooking] })).status).toBe(400)
})
