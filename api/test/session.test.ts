import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { DEMO_EMAIL, DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from '../src/db/seed.js'

const app = createApp()
const BACK_OFFICE = 'http://localhost:5173' // the default allowed origin outside production
const COOKIE = '__Host-kontwa_session'

const openSession = (identifier = DEMO_OWNER_EMAIL, password = DEMO_PASSWORD) =>
  request(app).post('/auth/session').set('Origin', BACK_OFFICE).send({ identifier, password })
/** The `name=value` part of the session cookie, as a browser would send it back. */
const cookieOf = (res: request.Response) => {
  const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])
  return setCookie.find((c) => c.startsWith(`${COOKIE}=`))?.split(';')[0]
}

beforeEach(async () => {
  await migrate()
  await seed()
})

afterAll(() => pool.end())

describe('back-office session', () => {
  it('opens a session in an httpOnly, Secure, SameSite=Strict cookie, then /me works with it', async () => {
    const res = await openSession()
    expect(res.status).toBe(200)
    expect(res.body.employee).toMatchObject({ fullName: 'Patronne Démo', role: 'owner' })
    expect(res.body.token).toBeUndefined() // nothing a script could read
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join()
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/Secure/i)
    expect(setCookie).toMatch(/SameSite=Strict/i)
    expect(setCookie).toMatch(/Path=\//)

    const me = await request(app).get('/me').set('Cookie', cookieOf(res)!)
    expect(me.status).toBe(200)
    expect(me.body.role).toBe('owner')
  })

  it('refuses a seller: the till is their tool', async () => {
    const res = await openSession(DEMO_EMAIL)
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('back_office_forbidden')
    expect(cookieOf(res)).toBeUndefined()
  })

  it('refuses a wrong password without a cookie', async () => {
    const res = await openSession(DEMO_OWNER_EMAIL, 'nope')
    expect(res.status).toBe(401)
    expect(cookieOf(res)).toBeUndefined()
  })

  it('stores only a hash of the token', async () => {
    const value = cookieOf(await openSession())!.split('=')[1]!
    const { rows } = await pool.query('SELECT token_hash FROM sessions')
    expect(rows).toHaveLength(1)
    expect(rows[0].token_hash).not.toContain(value)
  })

  it('logging out ends the session on the server, not just in the browser', async () => {
    const cookie = cookieOf(await openSession())!
    const out = await request(app).delete('/auth/session').set('Origin', BACK_OFFICE).set('Cookie', cookie)
    expect(out.status).toBe(204)
    expect(([] as string[]).concat(out.headers['set-cookie'] ?? []).join()).toMatch(new RegExp(`${COOKIE}=;`))
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401)
  })

  it('an expired session is refused', async () => {
    const cookie = cookieOf(await openSession())!
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 second'`)
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401)
  })

  it('a deactivated employee loses the session at the next request', async () => {
    const cookie = cookieOf(await openSession())!
    await pool.query(`UPDATE employees SET status = 'inactive', pin_hmac = NULL WHERE role = 'owner'`)
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(403)
  })

  it('an unknown cookie is refused', async () => {
    expect((await request(app).get('/me').set('Cookie', `${COOKIE}=forged`)).status).toBe(401)
  })
})

describe('cross-site requests', () => {
  it('a change sent with the cookie from another site is refused (CSRF)', async () => {
    const cookie = cookieOf(await openSession())!
    const forged = await request(app).put('/settings/receipt').set('Cookie', cookie).set('Origin', 'https://evil.example').send({ footer: 'x' })
    expect(forged.status).toBe(403)
    expect(forged.body.error.code).toBe('origin_forbidden')
    const noOrigin = await request(app).put('/settings/receipt').set('Cookie', cookie).send({ footer: 'x' })
    expect(noOrigin.status).toBe(403)
    const fromBackOffice = await request(app).put('/settings/receipt').set('Cookie', cookie).set('Origin', BACK_OFFICE).send({ footer: 'Mèsi' })
    expect(fromBackOffice.status).toBeLessThan(300)
  })

  it('reading with the cookie needs no Origin', async () => {
    const cookie = cookieOf(await openSession())!
    expect((await request(app).get('/products').set('Cookie', cookie)).status).toBe(200)
  })

  it('CORS answers the back-office origin only, with credentials', async () => {
    const allowed = await request(app).options('/me').set('Origin', BACK_OFFICE).set('Access-Control-Request-Method', 'GET')
    expect(allowed.headers['access-control-allow-origin']).toBe(BACK_OFFICE)
    expect(allowed.headers['access-control-allow-credentials']).toBe('true')
    const other = await request(app).options('/me').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET')
    expect(other.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('the till keeps its Bearer token, with no Origin check', async () => {
    const token = (await request(app).post('/auth/login').send({ identifier: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD })).body.token
    const res = await request(app).put('/settings/receipt').set('Authorization', `Bearer ${token}`).send({ footer: 'x' })
    expect(res.status).toBeLessThan(300)
  })
})
