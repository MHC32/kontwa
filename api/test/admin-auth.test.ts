import bcrypt from 'bcryptjs'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { invite } from '../src/admin/auth.js'
import { base32, codeAt, matchingWindow, secretOf, windowAt } from '../src/admin/totp.js'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'
import { CONSOLE, resetTeam, teamCookieOf, teamMember } from './helpers.js'

const app = createApp()
const post = (path: string, body: object, cookie?: string) =>
  request(app)
    .post(path)
    .set({ Origin: CONSOLE, ...(cookie && { Cookie: cookie }) })
    .send(body)
const me = (cookie: string) => request(app).get('/admin/me').set('Cookie', cookie)
const codeNow = (id: number, seed: string, shift = 0) => codeAt(secretOf(id, seed), windowAt(Date.now()) + shift)

/** A member with a password and no double authentication yet, as after accepting the invitation. */
async function newcomer(role = 'support') {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO team_members (email, full_name, role, password_hash) VALUES ('kervens@kontwa.test', 'Kervens Louis', $1, $2) RETURNING id`,
    [role, bcrypt.hashSync('mot-de-passe-equipe', 4)],
  )
  return rows[0]!.id
}
const login = (email = 'kervens@kontwa.test', password = 'mot-de-passe-equipe') => post('/admin/auth/login', { email, password })

beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
})
afterAll(() => pool.end())

describe('time-based codes', () => {
  // RFC 6238, appendix B (SHA-1, 8 digits): the same codes as every authenticator app.
  const secret = Buffer.from('12345678901234567890')
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ])('at %i s the code is %s', (seconds, code) => {
    expect(codeAt(secret, windowAt(seconds * 1000), 8)).toBe(code)
  })

  it('writes the secret in base32, as the QR code needs', () => {
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  })

  it('accepts one step either side of now, no more', () => {
    const now = 1_700_000_000_000
    const at = (shift: number) => codeAt(secret, windowAt(now) + shift)
    expect(matchingWindow(secret, at(-1), now)).toBe(windowAt(now) - 1)
    expect(matchingWindow(secret, at(1), now)).toBe(windowAt(now) + 1)
    expect(matchingWindow(secret, at(2), now)).toBeNull()
    expect(matchingWindow(secret, '12345', now)).toBeNull()
  })
})

describe('signing in to the console', () => {
  it('the first time, the password opens nothing but the setup of the double authentication', async () => {
    const id = await newcomer()
    const step1 = await login()
    expect(step1.status).toBe(200)
    expect(step1.body).toMatchObject({ member: { fullName: 'Kervens Louis', role: 'support' }, next: 'setup' })
    const pending = teamCookieOf(step1)!
    expect((await me(pending)).status).toBe(401)
    expect((await post('/admin/auth/code', { code: '000000' }, pending)).body.error.code).toBe('two_factor_not_enabled')

    const setup = await post('/admin/auth/two-factor/setup', {}, pending)
    expect(setup.status).toBe(200)
    expect(setup.body.uri).toMatch(/^otpauth:\/\/totp\/Kontwa%20Console%3Akervens%40kontwa\.test\?secret=[A-Z2-7]{32}&issuer=Kontwa%20Console/)
    const { rows } = await pool.query('SELECT totp_seed FROM team_members WHERE id = $1', [id])
    expect(setup.body.secret).toBe(base32(secretOf(id, rows[0].totp_seed))) // the database keeps the seed, never the secret
    expect(JSON.stringify(rows)).not.toContain(setup.body.secret)

    expect((await post('/admin/auth/two-factor/enable', { code: '000000' }, pending)).status).toBe(401)
    const done = await post('/admin/auth/two-factor/enable', { code: codeNow(id, rows[0].totp_seed) }, pending)
    expect(done.status).toBe(200)
    const full = teamCookieOf(done)!
    expect(full).not.toBe(pending) // a new token: the half one is gone
    expect((await me(pending)).status).toBe(401)
    expect((await me(full)).body).toMatchObject({ fullName: 'Kervens Louis', role: 'support', rights: expect.arrayContaining(['support.open']) })

    const audit = await pool.query('SELECT member_name, member_role, type, action FROM team_audit')
    expect(audit.rows).toEqual([{ member_name: 'Kervens Louis', member_role: 'Support', type: 'login', action: 'two_factor_enabled' }])
  })

  it('once it is on, the password alone cannot put another phone in its place', async () => {
    const member = await teamMember('support', 'Kervens')
    const pending = teamCookieOf(await login(member.email, member.password))!
    expect((await post('/admin/auth/two-factor/setup', {}, pending)).body.error.code).toBe('two_factor_enabled')
    expect((await post('/admin/auth/two-factor/enable', { code: '000000' }, pending)).body.error.code).toBe('two_factor_enabled')
  })

  it('signs in with password then code, and a code works only once', async () => {
    const member = await teamMember('billing', 'Roseline')
    const step1 = await login(member.email, member.password)
    expect(step1.body.next).toBe('code')
    const code = codeNow(member.id, member.seed)
    const ok = await post('/admin/auth/code', { code }, teamCookieOf(step1))
    expect(ok.status).toBe(200)
    expect((await me(teamCookieOf(ok)!)).status).toBe(200)

    const again = await post('/admin/auth/code', { code }, teamCookieOf(await login(member.email, member.password)))
    expect(again.status).toBe(401) // seen once already: a code read over a shoulder does not open a second session
    expect(again.body.error.code).toBe('invalid_code')
  })

  it('locks the code after five wrong tries, whatever the right one is', async () => {
    const member = await teamMember('tech')
    const pending = teamCookieOf(await login(member.email, member.password))!
    const wrong = codeNow(member.id, member.seed, 5)
    for (let i = 0; i < 5; i++) expect((await post('/admin/auth/code', { code: wrong }, pending)).status).toBe(401)
    const locked = await post('/admin/auth/code', { code: codeNow(member.id, member.seed) }, pending)
    expect(locked.status).toBe(429)
  })

  it('says the same for an unknown e-mail and a wrong password, and gives no cookie', async () => {
    const member = await teamMember('founder')
    const wrong = await login(member.email, 'pas-le-bon')
    const unknown = await login('personne@kontwa.test', 'pas-le-bon')
    expect([wrong.status, unknown.status]).toEqual([401, 401])
    expect(wrong.body).toEqual(unknown.body)
    expect(teamCookieOf(wrong)).toBeUndefined()
  })

  it('a half session expires on its own', async () => {
    const member = await teamMember('support')
    const pending = teamCookieOf(await login(member.email, member.password))!
    await pool.query(`UPDATE team_sessions SET expires_at = now() - interval '1 second' WHERE NOT verified`)
    expect((await post('/admin/auth/code', { code: codeNow(member.id, member.seed) }, pending)).status).toBe(401)
  })

  it('a deactivated member is out at the next request', async () => {
    const member = await teamMember('support')
    await pool.query(`UPDATE team_members SET status = 'inactive' WHERE id = $1`, [member.id])
    expect((await me(member.cookie)).status).toBe(401)
    expect((await login(member.email, member.password)).status).toBe(403)
  })

  it('logging out ends the session on the server', async () => {
    const member = await teamMember('founder')
    expect((await request(app).delete('/admin/auth/session').set({ Origin: CONSOLE, Cookie: member.cookie })).status).toBe(204)
    expect((await me(member.cookie)).status).toBe(401)
    expect((await pool.query(`SELECT action, summary FROM team_audit`)).rows).toEqual([{ action: 'logout', summary: 'S’est déconnecté' }])
  })

  it('refuses a change that does not come from the console itself', async () => {
    const member = await teamMember('founder')
    const elsewhere = await request(app).post('/admin/auth/login').set('Origin', 'http://localhost:5173').send({ email: member.email, password: 'x' })
    expect(elsewhere.body.error.code).toBe('origin_forbidden')
    expect((await request(app).post('/admin/auth/login').send({ email: member.email, password: 'x' })).status).toBe(403)
  })
})

describe('the console and the shops stay apart', () => {
  it('a shop owner cannot open the console, and a team member cannot open a shop', async () => {
    const owner = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
    expect((await request(app).get('/admin/me').set('Authorization', `Bearer ${owner}`)).status).toBe(401)
    expect((await login(DEMO_OWNER_EMAIL, DEMO_PASSWORD)).status).toBe(401) // the shop's password is not a team password

    const member = await teamMember('founder')
    expect((await request(app).get('/me').set('Cookie', member.cookie)).status).toBe(401)
  })

  it('an unknown console address answers 404, never a shop route', async () => {
    const member = await teamMember('founder')
    const res = await request(app).get('/admin/store/products').set('Cookie', member.cookie)
    expect(res.status).toBe(404)
  })
})

describe('invitations and founders', () => {
  it('an invitation sets the password once', async () => {
    const id = await newcomer()
    const { token } = await invite(pool, id)
    const set = await post('/admin/auth/invitation', { token, password: 'un-nouveau-mot-de-passe' })
    expect(set.body).toEqual({ email: 'kervens@kontwa.test' })
    expect((await login('kervens@kontwa.test', 'un-nouveau-mot-de-passe')).status).toBe(200)
    expect((await post('/admin/auth/invitation', { token, password: 'encore-un-autre' })).status).toBe(404)
  })

  it('the database refuses a third founder', async () => {
    await teamMember('founder', 'Hantz')
    await teamMember('founder', 'Jonas')
    await expect(
      pool.query(`INSERT INTO team_members (email, full_name, role, founder_seat) VALUES ('trois@kontwa.test', 'Trois', 'founder', 3)`),
    ).rejects.toMatchObject({ code: '23514' }) // CHECK
    await expect(
      pool.query(`INSERT INTO team_members (email, full_name, role, founder_seat) VALUES ('trois@kontwa.test', 'Trois', 'founder', 1)`),
    ).rejects.toMatchObject({ code: '23505' }) // UNIQUE
    await expect(
      pool.query(`INSERT INTO team_members (email, full_name, role) VALUES ('trois@kontwa.test', 'Trois', 'founder')`),
    ).rejects.toMatchObject({
      code: '23514',
    })
  })
})
