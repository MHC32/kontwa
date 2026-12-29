import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { audit } from '../src/admin/audit.js'
import { can, TEAM_RIGHTS } from '../src/admin/rights.js'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { seed } from '../src/db/seed.js'
import { CONSOLE, type Member, resetTeam, teamMember } from './helpers.js'

const app = createApp()
const as = (member: Member) => ({ Cookie: member.cookie, Origin: CONSOLE })
const get = (member: Member, path: string) => request(app).get(path).set(as(member))
const post = (member: Member, path: string, body: object) => request(app).post(path).set(as(member)).send(body)
const put = (member: Member, path: string, body: object) => request(app).put(path).set(as(member)).send(body)

let founder: Member
beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
  founder = await teamMember('founder', 'Hantz')
})
afterAll(() => pool.end())

describe('rights', () => {
  it('follows the table of the console, line for line', () => {
    const table = Object.fromEntries(
      (Object.keys(TEAM_RIGHTS) as (keyof typeof TEAM_RIGHTS)[]).map((right) => [
        right,
        (['founder', 'billing', 'support', 'tech'] as const).map((role) => (can(role, right) ? 1 : 0)).join(''),
      ]),
    )
    expect(table).toEqual({
      'shops.read': '1111',
      'payments.record': '1100',
      'support.open': '1011',
      'devices.block': '1011',
      'health.read': '1011',
      'team.manage': '1000',
      'audit.read': '1000',
      'grave.request': '1000',
    })
  })

  it('only a founder manages the team', async () => {
    const support = await teamMember('support')
    expect((await get(support, '/admin/team')).status).toBe(403)
    expect((await post(support, '/admin/team', { email: 'x@kontwa.test', fullName: 'X', role: 'tech' })).status).toBe(403)
  })
})

describe('the team', () => {
  it('invites a member, who gets a link once and no password until they use it', async () => {
    const res = await post(founder, '/admin/team', { email: 'Daphnee@Kontwa.test', fullName: 'Daphnée Étienne', role: 'tech' })
    expect(res.status).toBe(201)
    expect(res.body.invitation.token).toMatch(/^[\w-]{43}$/)
    const list = (await get(founder, '/admin/team')).body.members
    expect(list.map((m: { fullName: string }) => m.fullName)).toEqual(['Hantz', 'Daphnée Étienne'])
    expect(list[1]).toMatchObject({ email: 'daphnee@kontwa.test', role: 'tech', twoFactor: false, invited: true })
    const accepted = await request(app)
      .post('/admin/auth/invitation')
      .set('Origin', CONSOLE)
      .send({ token: res.body.invitation.token, password: 'mot-de-passe-de-daphnee' })
    expect(accepted.status).toBe(200)
    expect((await post(founder, '/admin/team', { email: 'daphnee@kontwa.test', fullName: 'Autre', role: 'tech' })).body.error.code).toBe(
      'email_taken',
    )
  })

  it('never makes a founder', async () => {
    const res = await post(founder, '/admin/team', { email: 'jonas@kontwa.test', fullName: 'Jonas', role: 'founder' })
    expect(res.status).toBe(400)
  })

  it('changes a role and closes an account with a reason; a closed account is out at once', async () => {
    const support = await teamMember('support', 'Kervens Louis')
    expect((await put(founder, `/admin/team/${support.id}`, { role: 'tech' })).status).toBe(400) // no reason
    expect((await put(founder, `/admin/team/${support.id}`, { role: 'tech', reason: 'Passe à l’équipe technique' })).status).toBe(204)
    expect((await get(support, '/admin/me')).body.role).toBe('tech')
    expect((await put(founder, `/admin/team/${support.id}`, { active: false, reason: 'A quitté Kontwa le 28 décembre' })).status).toBe(204)
    expect((await get(support, '/admin/me')).status).toBe(401)
    const { rows } = await pool.query(`SELECT summary, reason FROM team_audit WHERE action = 'member.changed' ORDER BY id`)
    expect(rows).toEqual([
      { summary: 'A modifié Kervens Louis : rôle Technique', reason: 'Passe à l’équipe technique' },
      { summary: 'A modifié Kervens Louis : compte fermé', reason: 'A quitté Kontwa le 28 décembre' },
    ])
  })

  it('leaves founders alone: their agreement must keep its meaning', async () => {
    const other = await teamMember('founder', 'Jonas')
    expect((await put(founder, `/admin/team/${other.id}`, { active: false, reason: 'Pour voir ce qui se passe' })).status).toBe(403)
    expect((await post(founder, `/admin/team/${other.id}/reset`, { reason: 'Pour voir ce qui se passe' })).status).toBe(404)
    expect((await get(other, '/admin/me')).status).toBe(200)
  })

  it('a reset ends the sessions and asks for password and code again', async () => {
    const billing = await teamMember('billing', 'Roseline')
    const res = await post(founder, `/admin/team/${billing.id}/reset`, { reason: 'Téléphone perdu dans un taptap' })
    expect(res.status).toBe(200)
    expect(res.body.invitation.token).toBeTruthy()
    expect((await get(billing, '/admin/me')).status).toBe(401)
    const { rows } = await pool.query('SELECT password_hash, totp_seed, totp_enabled_at FROM team_members WHERE id = $1', [billing.id])
    expect(rows[0]).toEqual({ password_hash: null, totp_seed: null, totp_enabled_at: null })
  })
})

describe('the journal', () => {
  async function write() {
    const support = await teamMember('support', 'Kervens Louis')
    const me = (m: Member, fullName: string, role: 'founder' | 'support') => ({ memberId: m.id, fullName, role })
    await audit(pool, me(support, 'Kervens Louis', 'support'), {
      type: 'support',
      action: 'support.opened',
      summary: 'A ouvert la vue support',
      businessId: 1,
      reason: 'La propriétaire ne trouve plus ses tickets annulés.',
    })
    await audit(pool, me(founder, 'Hantz', 'founder'), {
      type: 'payment',
      action: 'payment.recorded',
      summary: 'A enregistré 1 000 HTG, MonCash',
      businessId: 1,
    })
    return support
  }

  it('lists the newest first, filtered by member, type or text, accents or not', async () => {
    const support = await write()
    const all = (await get(founder, '/admin/audit')).body.entries
    expect(all.map((e: { action: string }) => e.action)).toEqual(['payment.recorded', 'support.opened'])
    expect(all[1]).toMatchObject({ memberName: 'Kervens Louis', memberRole: 'Support', businessName: 'Boutik Solèy' })

    const only = async (query: string) => (await get(founder, `/admin/audit?${query}`)).body.entries.map((e: { action: string }) => e.action)
    expect(await only(`member=${support.id}`)).toEqual(['support.opened'])
    expect(await only('type=payment')).toEqual(['payment.recorded'])
    expect(await only('q=annules')).toEqual(['support.opened']) // "annulés" in the reason
    expect(await only('q=SOLEY')).toEqual(['payment.recorded', 'support.opened']) // the business name
    expect(await only('q=100%25')).toEqual([]) // a % is a character, not a wildcard
  })

  it('is kept for founders only', async () => {
    const support = await write()
    expect((await get(support, '/admin/audit')).status).toBe(403)
  })

  it('cannot be changed nor erased, even straight in the database', async () => {
    await write()
    await expect(pool.query(`UPDATE team_audit SET reason = ''`)).rejects.toThrow(/append-only/)
    await expect(pool.query('DELETE FROM team_audit')).rejects.toThrow(/append-only/)
  })
})
