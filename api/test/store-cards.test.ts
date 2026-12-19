import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
let seller = ''
let owner = ''
let cashId = 0
let cardMethodId = 0
const post = (path: string, body: object = {}, token = owner) =>
  request(app)
    .post(path)
    .set({ Authorization: `Bearer ${token}` })
    .send(body)
const login = async (identifier: string) =>
  (await request(app).post('/auth/login').send({ identifier, password: DEMO_PASSWORD })).body.token as string
const methodId = async (kind: string) => (await pool.query<{ id: number }>('SELECT id FROM payment_methods WHERE kind = $1', [kind])).rows[0]!.id

const topUp = (id: number, amountCents: number, clientId = randomUUID(), method = cashId) =>
  post(`/store-cards/${id}/top-ups`, { clientId, amountCents, methodId: method })
const newCard = async (balanceCents = 200_000) => {
  const card = (await post('/store-cards', { holderName: 'Cliente Démo', pin: '4321' })).body as { id: number; token: string }
  if (balanceCents) await topUp(card.id, balanceCents)
  return card
}
// Huile = 450 HTG (no PIN); two Riz = 1 500 HTG (PIN).
const SMALL = { items: [{ productId: 2, quantity: 1 }], amountCents: 45_000 }
const BIG = { items: [{ productId: 1, quantity: 2 }], amountCents: 150_000 }
const pay = (cardToken: string, sale = SMALL, pin?: string, clientId = randomUUID()) =>
  post('/tickets', { clientId, items: sale.items, payments: [{ methodId: cardMethodId, amountCents: sale.amountCents, cardToken, pin }] }, seller)
const balanceOf = async (id: number) => {
  const { rows } = await pool.query(
    'SELECT balance_cents, (SELECT coalesce(sum(amount_cents), 0)::int FROM store_card_movements WHERE card_id = $1) AS moved FROM store_cards WHERE id = $1',
    [id],
  )
  expect(rows[0].moved).toBe(rows[0].balance_cents) // the history always explains the balance
  return rows[0].balance_cents as number
}
const ticketCount = async () => Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count)

beforeEach(async () => {
  await migrate()
  await seed()
  seller = await login(DEMO_EMAIL)
  owner = await login(DEMO_OWNER_EMAIL)
  cashId = await methodId('cash')
  cardMethodId = await methodId('store_card')
})

afterAll(() => pool.end())

describe('store card payment', () => {
  it('charges the card and records the sale, with what is left for the receipt', async () => {
    const card = await newCard()
    const res = await pay(card.token)
    expect(res.status).toBe(201)
    expect(res.body.payments).toMatchObject([{ kind: 'store_card', amountCents: 45_000, card: { id: card.id, balanceCents: 155_000 } }])
    expect(await balanceOf(card.id)).toBe(155_000)
  })

  it('charges once when the till resends the sale', async () => {
    const card = await newCard()
    const clientId = randomUUID()
    const first = await pay(card.token, SMALL, undefined, clientId)
    const again = await pay(card.token, SMALL, undefined, clientId)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
    expect(await balanceOf(card.id)).toBe(155_000)
  })

  it('refuses more than the balance, and sells nothing', async () => {
    const card = await newCard(40_000)
    const res = await pay(card.token)
    expect(res.body.error.code).toBe('card_balance_insufficient')
    expect([await balanceOf(card.id), await ticketCount()]).toEqual([40_000, 0])
  })

  it('two taps at once never spend the same money', async () => {
    const card = await newCard(50_000)
    const statuses = (await Promise.all([pay(card.token), pay(card.token)])).map((r) => r.status).sort()
    expect(statuses).toEqual([201, 422])
    expect([await balanceOf(card.id), await ticketCount()]).toEqual([5_000, 1])
  })

  it('leaves the card alone when the sale itself is refused', async () => {
    const card = await newCard()
    expect((await pay(card.token, { items: SMALL.items, amountCents: 40_000 })).body.error.code).toBe('amount_insufficient')
    expect(await balanceOf(card.id)).toBe(200_000)
  })

  it('pays part of a ticket, the rest in cash', async () => {
    const card = await newCard(20_000)
    const payments = [
      { methodId: cardMethodId, amountCents: 20_000, cardToken: card.token },
      { methodId: cashId, tenderedCents: 25_000 },
    ]
    expect((await post('/tickets', { clientId: randomUUID(), items: SMALL.items, payments }, seller)).status).toBe(201)
    expect(await balanceOf(card.id)).toBe(0)
  })

  it('needs a tapped card: an amount alone, or a card on another method, is refused', async () => {
    const card = await newCard()
    const sell = (payment: object) => post('/tickets', { clientId: randomUUID(), items: SMALL.items, payments: [payment] }, seller)
    expect((await sell({ methodId: cardMethodId, amountCents: 45_000 })).status).toBe(400)
    expect((await sell({ methodId: await methodId('card'), amountCents: 45_000, cardToken: card.token })).status).toBe(400)
    expect((await pay('A'.repeat(22))).body.error.code).toBe('card_not_found')
  })
})

describe('card PIN', () => {
  it('is asked from 1 000 HTG', async () => {
    const card = await newCard()
    expect((await pay(card.token, BIG)).body.error.code).toBe('card_pin_required')
    expect((await pay(card.token, BIG, '0000')).body.error.code).toBe('card_pin_invalid')
    expect((await pay(card.token, BIG, '4321')).status).toBe(201)
  })

  it('blocks the card after five wrong tries, even sent together', async () => {
    const card = await newCard()
    const codes = (await Promise.all(Array.from({ length: 8 }, () => pay(card.token, BIG, '0000')))).map((r) => r.body.error.code)
    expect(codes.filter((c) => c === 'card_pin_invalid')).toHaveLength(4)
    expect((await pay(card.token, BIG, '4321')).body.error.code).toBe('card_blocked')
    expect((await pay(card.token)).body.error.code).toBe('card_blocked')
  })

  it('a correct PIN clears the earlier mistakes', async () => {
    const card = await newCard(400_000)
    for (let i = 0; i < 4; i++) await pay(card.token, BIG, '0000')
    expect((await pay(card.token, BIG, '4321')).status).toBe(201)
    expect((await pay(card.token, BIG, '0000')).body.error.code).toBe('card_pin_invalid')
  })
})

describe('money back', () => {
  it('a cancelled sale returns to the card', async () => {
    const card = await newCard()
    const ticket = (await pay(card.token)).body
    expect((await post(`/tickets/${ticket.id}/cancel`, { reason: 'Erreur' })).status).toBe(200)
    expect(await balanceOf(card.id)).toBe(200_000)
  })

  it('a refund goes back to the card that paid, even if it was blocked since', async () => {
    const card = await newCard()
    const ticket = (await pay(card.token)).body
    await post(`/store-cards/${card.id}/block`)
    const body = { clientId: randomUUID(), items: SMALL.items, methodId: cardMethodId }
    expect((await post(`/tickets/${ticket.id}/refund`, body)).status).toBe(201)
    expect((await post(`/tickets/${ticket.id}/refund`, body)).status).toBe(200)
    expect(await balanceOf(card.id)).toBe(200_000)
  })

  it('refuses a card refund for a sale paid in cash', async () => {
    const payments = [{ methodId: cashId, tenderedCents: 45_000 }]
    const ticket = (await post('/tickets', { clientId: randomUUID(), items: SMALL.items, payments }, seller)).body
    const res = await post(`/tickets/${ticket.id}/refund`, { clientId: randomUUID(), items: SMALL.items, methodId: cardMethodId })
    expect(res.body.error.code).toBe('refund_method_unsupported')
  })
})

describe('managing cards', () => {
  it('shows the code once and stores only its hash', async () => {
    const card = await newCard(0)
    const stored = JSON.stringify((await pool.query('SELECT * FROM store_cards')).rows)
    expect(stored).not.toContain(card.token)
    const read = await request(app)
      .get(`/store-cards/${card.id}`)
      .set({ Authorization: `Bearer ${owner}` })
    expect(read.body).toMatchObject({ holderName: 'Cliente Démo', balanceCents: 0, movements: [] })
    expect(JSON.stringify(read.body)).not.toContain(card.token)
  })

  it('a resent top-up credits once; the same id with another amount is refused', async () => {
    const card = await newCard(0)
    const clientId = randomUUID()
    expect((await topUp(card.id, 10_000, clientId)).status).toBe(201)
    expect((await topUp(card.id, 10_000, clientId)).body.balanceCents).toBe(10_000)
    expect((await topUp(card.id, 20_000, clientId)).status).toBe(422)
    expect(await balanceOf(card.id)).toBe(10_000)
  })

  it('caps the balance, and refuses mobile money or a card as the source', async () => {
    const card = await newCard(4_990_000)
    expect((await topUp(card.id, 20_000)).body.error.code).toBe('card_balance_limit')
    expect((await topUp(card.id, 1_000, randomUUID(), await methodId('mobile'))).status).toBe(404)
    expect((await topUp(card.id, 1_000, randomUUID(), cardMethodId)).status).toBe(404)
  })

  it('replaces a lost card: same balance, old chip dead, new PIN', async () => {
    const card = await newCard()
    await post(`/store-cards/${card.id}/block`)
    const fresh = (await post(`/store-cards/${card.id}/replace`, { pin: '8765' })).body
    expect((await pay(card.token)).body.error.code).toBe('card_not_found')
    expect((await pay(fresh.token, BIG, '8765')).status).toBe(201)
    expect(await balanceOf(card.id)).toBe(50_000)
  })

  it('lists the cards and what the shop owes their holders, blocked ones included', async () => {
    const card = await newCard(30_000)
    await newCard(20_000)
    await post(`/store-cards/${card.id}/block`)
    const res = await request(app)
      .get('/store-cards')
      .set({ Authorization: `Bearer ${owner}` })
    expect(res.body.owedCents).toBe(50_000)
    expect(res.body.cards.map((c: { status: string }) => c.status)).toEqual(['active', 'blocked'])
  })

  it('lets a seller read a balance, not create or fill cards', async () => {
    const card = await newCard()
    expect((await post('/store-cards/lookup', { token: card.token }, seller)).body.balanceCents).toBe(200_000)
    expect((await post('/store-cards', { holderName: 'X', pin: '1234' }, seller)).status).toBe(403)
    expect((await post(`/store-cards/${card.id}/top-ups`, {}, seller)).status).toBe(403)
  })

  it('a card of one store does not exist in another', async () => {
    const card = await newCard()
    const other = await pool.query<{ id: number }>(`INSERT INTO stores (name) VALUES ('Autre') RETURNING id`)
    await pool.query('UPDATE store_cards SET store_id = $1 WHERE id = $2', [other.rows[0]!.id, card.id])
    expect((await pay(card.token)).body.error.code).toBe('card_not_found')
    expect((await topUp(card.id, 1_000)).status).toBe(404)
    expect((await post(`/store-cards/${card.id}/replace`, { pin: '1111' })).status).toBe(404)
  })
})
