import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { addDays, addMonths, todayInHaiti } from '../src/subscription.js'
import { CONSOLE, type Member, resetTeam, teamMember } from './helpers.js'

const app = createApp()
const post = (member: Member, path: string, body: object = {}) => request(app).post(path).set({ Cookie: member.cookie, Origin: CONSOLE }).send(body)
const get = (member: Member, path: string) => request(app).get(path).set('Cookie', member.cookie)
const businessDue = async () => (await pool.query(`SELECT paid_until::text AS d FROM businesses WHERE id = 1`)).rows[0].d as string

let hantz: Member
let jonas: Member
beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
  hantz = await teamMember('founder', 'Hantz')
  jonas = await teamMember('founder', 'Jonas Pierre')
})
afterAll(() => pool.end())

describe('a grave action waits for the other founder', () => {
  it('suspending: asked by one, applied only when the other agrees', async () => {
    const ask = await post(hantz, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'Fraude signalée par MonCash, compte gelé' })
    expect(ask.status).toBe(201)
    expect(ask.body.what).toBe('Suspendre Boutik Solèy')
    expect((await pool.query('SELECT suspended_at FROM businesses WHERE id = 1')).rows[0].suspended_at).toBeNull() // not yet

    const own = await post(hantz, `/admin/requests/${ask.body.id}/approve`)
    expect(own.status).toBe(403)
    expect(own.body.error.code).toBe('own_request')

    const listed = (await get(jonas, '/admin/requests?state=pending')).body.requests
    expect(listed).toMatchObject([{ id: ask.body.id, what: 'Suspendre Boutik Solèy', requestedByName: 'Hantz', mine: false }])
    expect((await post(jonas, `/admin/requests/${ask.body.id}/approve`)).status).toBe(204)
    const { rows } = await pool.query('SELECT suspended_reason FROM businesses WHERE id = 1')
    expect(rows[0].suspended_reason).toBe('Fraude signalée par MonCash, compte gelé')
    expect((await post(jonas, `/admin/requests/${ask.body.id}/approve`)).body.error.code).toBe('request_decided') // once

    const journal = (await pool.query('SELECT member_name, action, summary FROM team_audit ORDER BY id')).rows
    expect(journal).toEqual([
      { member_name: 'Hantz', action: 'request.created', summary: 'A demandé : suspendre Boutik Solèy' },
      { member_name: 'Jonas Pierre', action: 'request.approved', summary: 'A approuvé : suspendre Boutik Solèy' },
      { member_name: 'Jonas Pierre', action: 'business.suspended', summary: 'A suspendu Boutik Solèy' },
    ])

    // Suspended by the team: the owner's back-office reads but does not write; one founder lifts it, with a reason.
    const owner = await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })
    const write = await request(app).post('/categories').set('Authorization', `Bearer ${owner.body.token}`).send({ name: 'Glaces', color: '#ffcb47' })
    expect(write.body.error.code).toBe('subscription_read_only')
    expect((await post(hantz, '/admin/businesses/1/resume', { reason: 'MonCash a levé le gel du compte' })).status).toBe(204)
    const again = await request(app).post('/categories').set('Authorization', `Bearer ${owner.body.token}`).send({ name: 'Glaces', color: '#ffcb47' })
    expect(again.status).toBe(201)
  })

  it('offering months moves the due date, without the thirteenth month', async () => {
    const before = await businessDue()
    const ask = await post(hantz, '/admin/businesses/1/requests', {
      kind: 'gift_months',
      months: 2,
      reason: 'Parrainage de Restoran Lakou et de Bijou Kreyòl',
    })
    expect(ask.body.what).toBe('Offrir 2 mois à Boutik Solèy')
    expect((await post(jonas, `/admin/requests/${ask.body.id}/approve`)).status).toBe(204)
    expect(await businessDue()).toBe(addMonths(before, 2))
    const { rows } = await pool.query(`SELECT kind, amount_cents, periods, request_id FROM subscription_payments`)
    expect(rows).toEqual([{ kind: 'gift', amount_cents: 0, periods: 2, request_id: ask.body.id }])
  })

  it('refunding never gives back more than was paid, and leaves the due date alone', async () => {
    const billing = await teamMember('billing')
    await pool.query('UPDATE businesses SET paid_until = $1 WHERE id = 1', [addDays(todayInHaiti(), -2)])
    const paid = await post(billing, '/admin/businesses/1/payments', {
      plan: 'month',
      periods: 1,
      method: 'transfer',
      amountCents: 100_000,
      receivedOn: todayInHaiti(),
      reference: 'SOGEBANK 77120044',
    })
    const due = await businessDue()
    const tooMuch = await post(jonas, '/admin/businesses/1/requests', {
      kind: 'refund',
      paymentId: paid.body.id,
      amountCents: 100_001,
      reason: 'Reçu deux fois',
    })
    expect(tooMuch.body.error.code).toBe('refund_too_large')
    const ask = await post(jonas, '/admin/businesses/1/requests', {
      kind: 'refund',
      paymentId: paid.body.id,
      amountCents: 100_000,
      reason: 'Paiement de novembre reçu deux fois, par virement et par MonCash.',
    })
    expect(ask.body.what).toBe('Rembourser 1 000 HTG à Boutik Solèy')
    expect((await post(hantz, `/admin/requests/${ask.body.id}/approve`)).status).toBe(204)
    expect(await businessDue()).toBe(due)
    const second = await post(jonas, '/admin/businesses/1/requests', {
      kind: 'refund',
      paymentId: paid.body.id,
      amountCents: 1,
      reason: 'Encore une fois',
    })
    expect(second.body.error.code).toBe('refund_too_large')
  })

  it('a refused or cancelled request changes nothing; only its author cancels it', async () => {
    const one = await post(hantz, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'Le propriétaire le demande lui-même' })
    expect((await post(jonas, `/admin/requests/${one.body.id}/cancel`)).body.error.code).toBe('not_your_request')
    expect((await post(jonas, `/admin/requests/${one.body.id}/refuse`)).status).toBe(204)
    const two = await post(hantz, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'Le propriétaire le demande encore' })
    expect((await post(hantz, `/admin/requests/${two.body.id}/cancel`)).status).toBe(204)
    expect((await pool.query('SELECT suspended_at FROM businesses WHERE id = 1')).rows[0].suspended_at).toBeNull()
    const states = (await get(hantz, '/admin/requests')).body.requests.map((r: { state: string }) => r.state)
    expect(states).toEqual(['cancelled', 'refused'])
  })

  it('is for founders only, and the database refuses one deciding on their own request', async () => {
    const billing = await teamMember('billing')
    expect((await post(billing, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'Je voudrais suspendre' })).status).toBe(403)
    expect((await get(billing, '/admin/requests')).status).toBe(403)
    const ask = await post(hantz, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'Fraude signalée par MonCash' })
    await expect(
      pool.query(`UPDATE team_requests SET state = 'approved', decided_by = requested_by, decided_at = now() WHERE id = $1`, [ask.body.id]),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('without the second founder, nothing happens: the request expires after 7 days, and the journal says so', async () => {
    const ask = await post(hantz, '/admin/businesses/1/requests', { kind: 'gift_months', months: 1, reason: 'Parrainage de Restoran Lakou' })
    await pool.query(`UPDATE team_requests SET requested_at = now() - interval '7 days 1 minute'`)
    const listed = (await get(jonas, '/admin/requests')).body.requests
    expect(listed).toMatchObject([{ id: ask.body.id, state: 'expired', decidedByName: null }])
    expect((await post(jonas, `/admin/requests/${ask.body.id}/approve`)).body.error.code).toBe('request_decided')
    const { rows } = await pool.query(`SELECT member_name, summary FROM team_audit WHERE action = 'request.expired'`)
    expect(rows).toEqual([{ member_name: 'Hantz', summary: 'Demande expirée sans l’accord du second fondateur : offrir 1 mois à Boutik Solèy' }])
    expect((await pool.query(`SELECT count(*)::int AS n FROM subscription_payments`)).rows[0].n).toBe(0)
  })

  it('asks for a reason', async () => {
    expect((await post(hantz, '/admin/businesses/1/requests', { kind: 'suspend', reason: 'non' })).status).toBe(400)
  })
})
