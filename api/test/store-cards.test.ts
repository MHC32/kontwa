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

describe('small payments that add up', () => {
  it('asks the PIN past 2 000 HTG since the last one, then starts again', async () => {
    const card = await newCard(1_000_000)
    for (let i = 0; i < 4; i++) expect((await pay(card.token)).status).toBe(201) // 1 800 HTG
    expect((await pay(card.token)).body.error.code).toBe('card_pin_required')
    expect((await pay(card.token, SMALL, '4321')).status).toBe(201)
    expect((await pay(card.token)).status).toBe(201)
  })

  it('holds when the payments arrive together', async () => {
    const card = await newCard(1_000_000)
    const paid = (await Promise.all(Array.from({ length: 8 }, () => pay(card.token)))).filter((r) => r.status === 201)
    expect(paid).toHaveLength(4)
  })

  it('follows the limits of the owner, whom a manager cannot replace', async () => {
    const card = await newCard()
    const put = (token: string) =>
      request(app)
        .put('/settings/cards')
        .set({ Authorization: `Bearer ${token}` })
        .send({ design: 'soley', pinFromCents: 0, pinlessMaxCents: 0 })
    await pool.query(`UPDATE employees SET role = 'manager' WHERE email = $1`, [DEMO_EMAIL])
    expect((await put(seller)).status).toBe(403)
    expect((await put(owner)).body).toEqual({ design: 'soley', pinFromCents: 0, pinlessMaxCents: 0 })
    expect((await pay(card.token)).body.error.code).toBe('card_pin_required')
  })
})

describe('mixed payments', () => {
  // 450 HTG: 200 on the card, 250 in cash.
  const mixedSale = async (cardToken: string) => {
    const payments = [
      { methodId: cardMethodId, amountCents: 20_000, cardToken },
      { methodId: cashId, tenderedCents: 25_000 },
    ]
    return (await post('/tickets', { clientId: randomUUID(), items: SMALL.items, payments }, seller)).body.id as number
  }

  it('gives back to the card what it paid, never more, and the rest in cash', async () => {
    const card = await newCard(20_000)
    const id = await mixedSale(card.token)
    const refund = (methodId: number) => post(`/tickets/${id}/refund`, { clientId: randomUUID(), items: SMALL.items, methodId })
    expect((await refund(cardMethodId)).body.error.code).toBe('refund_method_unsupported')
    const detail = await request(app)
      .get(`/tickets/${id}`)
      .set({ Authorization: `Bearer ${owner}` })
    expect(detail.body.cardRefundableCents).toBe(20_000)
    const done = await refund(cashId)
    expect(done.body.payments).toMatchObject([
      { kind: 'store_card', amountCents: 20_000 },
      { kind: 'cash', amountCents: 25_000 },
    ])
    expect(await balanceOf(card.id)).toBe(20_000)
  })

  it('never turns a card into cash, whatever the manager asks', async () => {
    const card = await newCard(300_000)
    const id = (await pay(card.token, BIG, '4321')).body.id
    const one = () => post(`/tickets/${id}/refund`, { clientId: randomUUID(), items: [{ productId: 1, quantity: 1 }], methodId: cashId })
    for (const res of [await one(), await one()]) expect(res.body.payments).toMatchObject([{ kind: 'store_card', amountCents: 75_000 }])
    expect(await balanceOf(card.id)).toBe(300_000)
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
    await post(`/store-cards/${card.id}/block`, { reason: 'Perdue' })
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

  it('takes a wrong top-up back once, with a reason, and only if the money is still there', async () => {
    const card = await newCard(0)
    await topUp(card.id, 50_000)
    const read = async () =>
      (
        await request(app)
          .get(`/store-cards/${card.id}`)
          .set({ Authorization: `Bearer ${owner}` })
      ).body
    const cancel = async (reason: string) => post(`/store-cards/${card.id}/top-ups/${(await read()).movements.at(-1).id}/cancel`, { reason })
    expect((await cancel(' ')).status).toBe(400)
    await pay(card.token)
    expect((await cancel('Erreur')).body.error.code).toBe('card_balance_insufficient')
    await topUp(card.id, 100_000)
    const codes = (await Promise.all([cancel('Erreur'), cancel('Erreur')])).map((r) => r.status).sort()
    expect(codes).toEqual([200, 409])
    expect(await balanceOf(card.id)).toBe(55_000)
    expect((await read()).movements).toMatchObject([{ kind: 'top_up_reversal', reason: 'Erreur' }, {}, {}, { kind: 'top_up', reversed: true }])
  })

  it('remembers who blocked and replaced a card, and why', async () => {
    const card = await newCard(0)
    expect((await post(`/store-cards/${card.id}/block`)).status).toBe(400)
    await post(`/store-cards/${card.id}/block`, { reason: 'Volée' })
    await post(`/store-cards/${card.id}/replace`, { reason: 'Volée', pin: '8765' })
    const read = await request(app)
      .get(`/store-cards/${card.id}`)
      .set({ Authorization: `Bearer ${owner}` })
    expect(read.body.events).toMatchObject([{ kind: 'replaced', reason: 'Volée' }, { kind: 'blocked', reason: 'Volée' }, { kind: 'created' }])
    expect(read.body.events[0].employeeName).toBeTruthy()
  })

  it('refuses the PINs a thief tries first', async () => {
    for (const pin of ['0000', '1234']) {
      expect((await post('/store-cards', { holderName: 'X', pin })).body.error.code).toBe('pin_too_simple')
    }
  })

  it('cannot rewrite the history, even from the database', async () => {
    const card = await newCard()
    await expect(pool.query('UPDATE store_card_movements SET amount_cents = 1 WHERE card_id = $1', [card.id])).rejects.toThrow('append-only')
    await expect(pool.query('DELETE FROM store_card_events WHERE card_id = $1', [card.id])).rejects.toThrow('append-only')
  })

  it('replaces a lost card: same balance, old chip dead, new PIN', async () => {
    const card = await newCard()
    await post(`/store-cards/${card.id}/block`, { reason: 'Perdue' })
    const fresh = (await post(`/store-cards/${card.id}/replace`, { pin: '8765', reason: 'Perdue' })).body
    expect((await pay(card.token)).body.error.code).toBe('card_not_found')
    expect((await pay(fresh.token, BIG, '8765')).status).toBe(201)
    expect(await balanceOf(card.id)).toBe(50_000)
  })

  it('numbers the customers of each shop, even created together, and prints a new card number on a replacement', async () => {
    const made = await Promise.all(['A', 'B', 'C'].map((holderName) => post('/store-cards', { holderName, pin: '4321' })))
    expect(made.map((r) => r.status)).toEqual([201, 201, 201])
    const numbers = made.map((r) => r.body.customerNumber as number).sort((a, b) => a - b)
    expect(numbers).toEqual([numbers[0], numbers[0]! + 1, numbers[0]! + 2])
    const first = made[0]!.body
    expect(first.cardNumber).toMatch(/^9509\d{8}$/)
    const fresh = (await post(`/store-cards/${first.id}/replace`, { pin: '8765', reason: 'Perdue' })).body
    expect(fresh.customerNumber).toBe(first.customerNumber)
    expect(fresh.cardNumber).not.toBe(first.cardNumber)
    // The printed number is no secret, so it must not open the card.
    expect((await post('/store-cards/lookup', { token: fresh.cardNumber })).status).not.toBe(200)
  })

  it('prints the design of the store unless another is chosen, and never repaints a card already made', async () => {
    const create = async (body: object = {}) => (await post('/store-cards', { holderName: 'A', pin: '4321', ...body })).body
    const before = await create()
    expect(before.design).toBe('soley')
    await pool.query(`UPDATE stores SET card_design = 'madras'`)
    expect((await create()).design).toBe('madras')
    expect((await create({ design: 'lanme' })).design).toBe('lanme')
    const read = await request(app)
      .get(`/store-cards/${before.id}`)
      .set({ Authorization: `Bearer ${owner}` })
    expect(read.body.design).toBe('soley')
    expect((await post('/store-cards', { holderName: 'A', pin: '4321', design: 'visa' })).status).toBe(400)
  })

  it('lists the cards and what the shop owes their holders, blocked ones included', async () => {
    const card = await newCard(30_000)
    await newCard(20_000)
    await post(`/store-cards/${card.id}/block`, { reason: 'Perdue' })
    const res = await request(app)
      .get('/store-cards')
      .set({ Authorization: `Bearer ${owner}` })
    expect(res.body.owedCents).toBe(50_000)
    expect(res.body.cards.map((c: { status: string }) => c.status)).toEqual(['active', 'blocked'])
  })

  it('lets a seller read a balance, not create or fill cards', async () => {
    const card = await newCard()
    expect((await post('/store-cards/lookup', { token: card.token }, seller)).body.balanceCents).toBe(200_000)
    expect((await post('/store-cards', { holderName: 'X', pin: '8765' }, seller)).status).toBe(403)
    expect((await post(`/store-cards/${card.id}/top-ups`, {}, seller)).status).toBe(403)
  })

  it('a card of one store does not exist in another', async () => {
    const card = await newCard()
    const other = await pool.query<{ id: number }>(`INSERT INTO stores (name) VALUES ('Autre') RETURNING id`)
    await pool.query('UPDATE store_cards SET store_id = $1 WHERE id = $2', [other.rows[0]!.id, card.id])
    expect((await pay(card.token)).body.error.code).toBe('card_not_found')
    expect((await topUp(card.id, 1_000)).status).toBe(404)
    expect((await post(`/store-cards/${card.id}/replace`, { pin: '8765', reason: 'Perdue' })).status).toBe(404)
  })
})
