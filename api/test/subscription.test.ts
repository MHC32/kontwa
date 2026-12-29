import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, DEMO_SELLER_PIN, seed } from '../src/db/seed.js'
import { addDays, addMonths, nextPaidUntil, type Subscription, statusOf, todayInHaiti } from '../src/subscription.js'
import { CONSOLE, installTill, type Member, resetTeam, teamMember } from './helpers.js'

const app = createApp()
afterAll(() => pool.end())
const BACK_OFFICE = 'http://localhost:5173'

// The console's own examples, on its frozen day: Tuesday 29 December 2026.
const TODAY = '2026-12-29'
const sub = (s: Partial<Subscription>): Subscription => ({
  plan: 'month',
  trialStartedOn: '2026-06-01',
  paidUntil: null,
  suspended: false,
  stores: 1,
  ...s,
})

describe('the rules of a subscription', () => {
  it.each([
    ['paid until 3 January: up to date', { paidUntil: '2027-01-03' }, { state: 'active', dueOn: '2027-01-03' }],
    ['due today: still up to date', { paidUntil: TODAY }, { state: 'active' }],
    ['due on 24 December: late, day 5 of 7', { paidUntil: '2026-12-24' }, { state: 'late', lateDays: 5, graceEndsOn: '2026-12-31' }],
    ['due on 22 December: last day of grace', { paidUntil: '2026-12-22' }, { state: 'late', lateDays: 7 }],
    ['due on 15 December: suspended, read-only', { paidUntil: '2026-12-15' }, { state: 'suspended', cause: 'unpaid', readOnly: true }],
    ['no sale yet: the trial has not started', { trialStartedOn: null }, { state: 'trial', trialDay: 0, trialEndsOn: null }],
    ['first sale on 27 December: trial, day 3 of 7', { trialStartedOn: '2026-12-27' }, { state: 'trial', trialDay: 3, trialEndsOn: '2027-01-02' }],
    ['first sale on 23 December: day 7, the last free one', { trialStartedOn: '2026-12-23' }, { state: 'trial', trialDay: 7 }],
    ['trial over, never paid: the grace applies too', { trialStartedOn: '2026-12-20' }, { state: 'late', lateDays: 3, dueOn: '2026-12-26' }],
    ['suspended by the team, even when paid', { paidUntil: '2027-06-01', suspended: true }, { state: 'suspended', cause: 'team' }],
  ])('%s', (_name, given, expected) => {
    expect(statusOf(sub(given as Partial<Subscription>), TODAY)).toMatchObject(expected)
  })

  it('adds months without overflowing into the next one', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28')
    expect(addMonths('2026-08-31', 3)).toBe('2026-11-30')
    expect(addMonths('2027-01-03', 1)).toBe('2027-02-03')
  })

  it('moves the due date as the console says', () => {
    // On time or late within the grace: the new period follows the old due date.
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2027-01-03' }, 'month', 1, TODAY)).toBe('2027-02-03')
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2026-12-24' }, 'month', 1, TODAY)).toBe('2027-01-24')
    // After the grace: from the day of the payment.
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2026-12-15' }, 'month', 1, TODAY)).toBe('2027-01-29')
    // Never paid: the trial's last day is the old due date. Paid during the trial, no free day is lost;
    // paid within the grace after it, the period follows it; long after it, from the day of the payment.
    expect(nextPaidUntil({ trialStartedOn: '2026-12-27', paidUntil: null }, 'month', 1, TODAY)).toBe('2027-02-02')
    expect(nextPaidUntil({ trialStartedOn: '2026-12-20', paidUntil: null }, 'month', 3, TODAY)).toBe('2027-03-26')
    expect(nextPaidUntil({ trialStartedOn: '2026-11-01', paidUntil: null }, 'month', 3, TODAY)).toBe('2027-03-29')
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: null }, 'month', 3, TODAY)).toBe('2027-03-29')
    // Twelve months give thirteen; weeks are seven days.
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2027-04-01' }, 'month', 12, TODAY)).toBe('2028-05-01')
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2026-12-31' }, 'week', 2, TODAY)).toBe('2027-01-14')
    // What counts is the day the money came in, not the day it is typed.
    expect(nextPaidUntil({ trialStartedOn: null, paidUntil: '2026-12-15' }, 'month', 1, '2026-12-20')).toBe('2027-01-15')
  })
})

describe('with the API', () => {
  let billing: Member
  let ownerCookie = ''
  let tillToken = ''
  let cashId = 0

  beforeEach(async () => {
    await migrate()
    await seed()
    await resetTeam()
    billing = await teamMember('billing', 'Roseline Michel')
    const session = await request(app)
      .post('/auth/session')
      .set('Origin', BACK_OFFICE)
      .send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })
    ownerCookie = ([] as string[])
      .concat(session.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-kontwa_session='))!
      .split(';')[0]!
    const device = await installTill(1)
    tillToken = (await request(app).post('/auth/pin').send({ device, pin: DEMO_SELLER_PIN })).body.token
    cashId = (await pool.query(`SELECT id FROM payment_methods WHERE kind = 'cash'`)).rows[0].id
  })
  const dueIn = (days: number) => pool.query('UPDATE businesses SET paid_until = $1 WHERE id = 1', [addDays(todayInHaiti(), days)])
  const office = (method: 'post' | 'put' | 'get', path: string, body?: object) =>
    request(app)[method](path).set({ Cookie: ownerCookie, Origin: BACK_OFFICE }).send(body)
  const till = (path: string, body: object) => request(app).post(path).set('Authorization', `Bearer ${tillToken}`).send(body)
  const pay = (body: object, member = billing) =>
    request(app)
      .post('/admin/businesses/1/payments')
      .set({ Cookie: member.cookie, Origin: CONSOLE })
      .send({ plan: 'month', periods: 1, method: 'moncash', amountCents: 100_000, receivedOn: todayInHaiti(), reference: 'MC-8821-4410', ...body })

  const sell = () =>
    till('/tickets', { clientId: randomUUID(), items: [{ productId: 1, quantity: 1 }], payments: [{ methodId: cashId, tenderedCents: 1_000_000 }] })

  it('the first sale starts the trial, the day it arrives', async () => {
    await pool.query('UPDATE businesses SET trial_started_on = NULL, paid_until = NULL')
    expect((await office('get', '/subscription')).body).toMatchObject({ state: 'trial', trialDay: 0 })
    expect((await sell()).status).toBe(201)
    expect((await office('get', '/subscription')).body).toMatchObject({ state: 'trial', trialDay: 1, trialEndsOn: addDays(todayInHaiti(), 6) })
  })

  describe('after the grace', () => {
    beforeEach(() => dueIn(-8))

    it('the back-office reads but no longer writes, and says why', async () => {
      expect((await office('get', '/store/products')).status).toBe(200)
      const write = await office('post', '/categories', { name: 'Glaces', color: '#ffcb47' })
      expect(write.status).toBe(402)
      expect(write.body.error).toMatchObject({ code: 'subscription_read_only', message: expect.stringContaining('La caisse continue de vendre') })
      expect((await office('get', '/subscription')).body).toMatchObject({ state: 'suspended', cause: 'unpaid', readOnly: true })
    })

    it('the till goes on selling, and opens and closes its drawer', async () => {
      expect((await sell()).status).toBe(201)
      const shift = await till('/shifts', { clientId: randomUUID(), floatCents: 100_000 })
      expect(shift.status).toBe(201)
      expect((await till(`/shifts/${shift.body.id}/close`, { countedCents: 100_000 })).status).not.toBe(402)
    })

    it('the owner can still install a till in place of a broken one', async () => {
      expect((await office('post', '/devices', { storeId: 1, name: 'Galaxy A16, comptoir' })).status).toBe(201)
    })

    it('the owner can still block a lost till', async () => {
      const { rows } = await pool.query('SELECT id FROM devices LIMIT 1')
      expect((await office('put', `/devices/${rows[0].id}`, { name: 'Test', blocked: true })).status).toBe(204)
    })

    it('a payment gives everything back at once', async () => {
      expect((await pay({})).status).toBe(201)
      expect((await office('post', '/categories', { name: 'Glaces', color: '#ffcb47' })).status).toBe(201)
    })
  })

  it('within the grace, nothing is locked yet', async () => {
    await dueIn(-7)
    expect((await office('post', '/categories', { name: 'Glaces', color: '#ffcb47' })).status).toBe(201)
  })

  describe('recording a payment', () => {
    it('moves the due date, writes the journal and shows it in the preview first', async () => {
      await dueIn(-3)
      const due = addDays(todayInHaiti(), -3)
      const preview = await request(app).get('/admin/businesses/1/payments/preview?plan=month&periods=12').set('Cookie', billing.cookie)
      expect(preview.body).toEqual({ stores: 1, expectedCents: 1_200_000, paidUntilBefore: due, paidUntilAfter: addMonths(due, 13) })

      const res = await pay({ periods: 12, amountCents: 1_200_000, method: 'natcash', reference: 'NC-55120983' })
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ paidUntil: addMonths(due, 13), status: { state: 'active' } })
      const { rows } = await pool.query(`SELECT member_name, type, summary, business_id, reason FROM team_audit WHERE type = 'payment'`)
      expect(rows).toEqual([
        { member_name: 'Roseline Michel', type: 'payment', summary: 'A enregistré 12 000 HTG, NatCash', business_id: 1, reason: 'Réf. NC-55120983' },
      ])
    })

    it('asks the amount of every shop', async () => {
      await pool.query(`INSERT INTO stores (business_id, name) VALUES (1, 'Delmas 75')`)
      const res = await pay({ amountCents: 100_000 })
      expect(res.status).toBe(422)
      expect(res.body.error.message).toBe('Attendu : 2 000 HTG. Corrigez le montant ou la période.')
      expect((await pay({ amountCents: 200_000 })).status).toBe(201)
    })

    it('refuses what cannot be true', async () => {
      expect((await pay({ reference: ' ' })).status).toBe(400)
      expect((await pay({ periods: 5, amountCents: 500_000 })).status).toBe(400)
      expect((await pay({ plan: 'week', periods: 3, amountCents: 75_000 })).status).toBe(400)
      expect((await pay({ receivedOn: addDays(todayInHaiti(), 1) })).body.error.code).toBe('future_payment')
      expect((await pay({})).status).toBe(201)
      expect((await pay({ reference: 'mc-8821-4410' })).body.error.code).toBe('reference_taken') // the same one, typed twice
    })

    it('is for billing and founders only', async () => {
      const support = await teamMember('support')
      expect((await pay({}, support)).status).toBe(403)
    })

    it('a week is 250 HTG a shop', async () => {
      expect((await pay({ plan: 'week', periods: 4, amountCents: 100_000 })).status).toBe(201)
      const { rows } = await pool.query(`SELECT plan, paid_until::text AS "paidUntil" FROM businesses WHERE id = 1`)
      expect(rows[0].plan).toBe('week')
    })
  })
})
