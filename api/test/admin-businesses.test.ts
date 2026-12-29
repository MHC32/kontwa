import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { addSecondStore, seed } from '../src/db/seed.js'
import { addDays, todayInHaiti } from '../src/subscription.js'
import { installTill, type Member, resetTeam, teamMember } from './helpers.js'

const app = createApp()
const get = (member: Member, path: string) => request(app).get(path).set('Cookie', member.cookie)

/** A business of its own, with an owner, in a given state of its subscription. */
async function business(name: string, place: string, owner: string, phone: string, sub: { trial?: number; due?: number }) {
  const today = todayInHaiti()
  const { rows } = await pool.query<{ id: number }>(
    `WITH b AS (INSERT INTO businesses (name, trial_started_on, paid_until) VALUES ($1, $2, $3) RETURNING id),
          s AS (INSERT INTO stores (business_id, name, address) SELECT id, $1, $4 FROM b RETURNING id, business_id)
     INSERT INTO employees (business_id, store_id, full_name, phone, password_hash, role) SELECT business_id, id, $5, $6, 'x', 'owner' FROM s
     RETURNING business_id AS id`,
    [name, sub.trial === undefined ? null : addDays(today, -sub.trial), sub.due === undefined ? null : addDays(today, sub.due), place, owner, phone],
  )
  return rows[0]!.id
}

let billing: Member
beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
  billing = await teamMember('billing', 'Roseline Michel')
  await business('Madras Mode', 'Canapé-Vert', 'Guerline Augustin', '+50931557702', { trial: 120, due: -5 })
  await business('Depo Bon Pri', 'Croix-des-Bouquets', 'Ricardo Louis', '+50944110298', { trial: 170, due: -14 })
  await business('Pharmacie Lakay', 'Tabarre', 'Edwige Lafontant', '+50938206615', { trial: 2 })
  await business('Salon Bèl Fanm', 'Carrefour', 'Nathalie Jean-Louis', '+50936019934', {})
})
afterAll(() => pool.end())

describe('the list of businesses', () => {
  it('counts each state and filters on one', async () => {
    const all = (await get(billing, '/admin/businesses')).body
    expect(all.counts).toEqual({ all: 5, active: 1, trial: 2, late: 1, suspended: 1 })
    expect(all.businesses.map((b: { name: string }) => b.name)).toEqual([
      'Boutik Solèy',
      'Depo Bon Pri',
      'Madras Mode',
      'Pharmacie Lakay',
      'Salon Bèl Fanm',
    ])
    const late = (await get(billing, '/admin/businesses?state=late')).body.businesses
    expect(late).toMatchObject([
      { name: 'Madras Mode', place: 'Canapé-Vert', ownerName: 'Guerline Augustin', status: { state: 'late', lateDays: 5 } },
    ])
  })

  it('finds a business without accents, by name, place, owner or phone', async () => {
    const find = async (q: string) =>
      (await get(billing, `/admin/businesses?q=${encodeURIComponent(q)}`)).body.businesses.map((b: { name: string }) => b.name)
    expect(await find('bel fanm')).toEqual(['Salon Bèl Fanm'])
    expect(await find('SOLEY')).toEqual(['Boutik Solèy'])
    expect(await find('canape')).toEqual(['Madras Mode'])
    expect(await find('ricardo')).toEqual(['Depo Bon Pri'])
    expect(await find('3155 7702')).toEqual(['Madras Mode'])
    expect(await find('rien du tout')).toEqual([])
  })
})

describe('the card of a business', () => {
  it('shows shops, people without PIN, tills, subscription and payments', async () => {
    await addSecondStore()
    await installTill(1)
    const card = (await get(billing, '/admin/businesses/1')).body
    expect(card.stores.map((s: { name: string }) => s.name)).toEqual(['Boutik Solèy', 'Solèy Pétion-Ville'])
    expect(card.employees.map((e: { fullName: string; role: string }) => [e.fullName, e.role])).toEqual([
      ['Patronne Démo', 'owner'],
      ['Gérante Démo', 'manager'],
      ['Vendeur Démo', 'seller'],
    ])
    expect(JSON.stringify(card)).not.toMatch(/pin|password|hash|token/i)
    expect(card.devices.tills).toMatchObject([{ name: 'Test', storeName: 'Boutik Solèy', blocked: false }])
    expect(card.subscription).toMatchObject({ state: 'active', plan: 'month', priceCents: 100_000 })
    expect(card.stores.length * card.subscription.priceCents).toBe(200_000) // one price per shop
    expect(card.payments).toEqual([])
    expect(card.supportAccesses).toEqual([])
    const support = await teamMember('support', 'Kervens Louis')
    await request(app)
      .post('/admin/businesses/1/support')
      .set({ Cookie: support.cookie, Origin: 'http://localhost:5174' })
      .send({ reason: 'L’imprimante ne sort plus le logo.' })
    const visits = (await get(billing, '/admin/businesses/1')).body.supportAccesses
    expect(visits).toMatchObject([{ memberName: 'Kervens Louis', memberRole: 'Support', reason: 'L’imprimante ne sort plus le logo.', open: true }])
    expect((await get(billing, '/admin/businesses/999')).status).toBe(404)
  })
})

describe('the home screen', () => {
  it('counts, lists what falls due this week and the late ones', async () => {
    await pool.query(`UPDATE businesses SET paid_until = $1 WHERE id = 1`, [addDays(todayInHaiti(), 3)])
    const home = (await get(billing, '/admin/summary')).body
    expect(home.counts).toEqual({ active: 1, trial: 2, late: 1, suspended: 1 })
    expect(home.dueSoon.map((b: { name: string }) => b.name)).toEqual(['Madras Mode', 'Boutik Solèy', 'Pharmacie Lakay'])
    expect(home.month).toEqual({ revenueCents: 0, payments: 0 })
    expect(home.pendingRequests).toBe(0)
  })
})
