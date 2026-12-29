import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { type Request, type RequestHandler, type Response, Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { assertNotLocked, countAttempt, forgetAttempts } from '../attempts.js'
import { emailSchema, hashToken, passwordSchema } from '../auth.js'
import { config } from '../config.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { audit } from './audit.js'
import { can, REASON_MIN, type TeamRight, type TeamRole } from './rights.js'
import { base32, matchingWindow, newSeed, otpauthUri, secretOf } from './totp.js'

/** A member of the Kontwa team, signed in with password and code. */
export type TeamAuth = { memberId: number; fullName: string; role: TeamRole }

const COOKIE = '__Host-kontwa_team' // not the back-office's: a shop's session never opens the console
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const
const PENDING_MINUTES = 10 // the time to find the phone and type the code
const SESSION_HOURS = 12 // a working day, then password and code again
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export const reasonSchema = z.string().trim().min(REASON_MIN, 'Écrivez le motif en quelques mots').max(500)
const codeBody = z.object({ code: z.string().trim() })

function readCookie(header: string | undefined): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=')
    if (key === COOKIE) return value.join('=')
  }
  return undefined
}

/**
 * The console's site only. SameSite=Strict already keeps the cookie from other sites; the Origin check is the second lock (CSRF),
 * and it also covers the login, so no other page can sign someone in to the console behind their back.
 */
export const checkOrigin: RequestHandler = (req, _res, next) => {
  if (!SAFE_METHODS.has(req.method) && !config.adminOrigins.includes(req.headers.origin ?? '')) {
    throw new HttpError(403, 'origin_forbidden', 'Requête refusée : origine non autorisée')
  }
  next()
}

type Member = {
  id: number
  fullName: string
  role: TeamRole
  email: string
  twoFactor: boolean
  seed: string | null
}
const MEMBER = `m.id, m.full_name AS "fullName", m.role, m.email, m.totp_enabled_at IS NOT NULL AS "twoFactor", m.totp_seed AS seed`

/** The member behind this cookie, if the session is open and of the kind asked. */
async function sessionMember(req: Request, verified: boolean): Promise<Member | null> {
  const token = readCookie(req.headers.cookie)
  if (!token) return null
  const { rows } = await pool.query<Member>(
    `SELECT ${MEMBER} FROM team_sessions s JOIN team_members m ON m.id = s.member_id
     WHERE s.token_hash = $1 AND s.verified = $2 AND s.expires_at > now() AND m.status = 'active'`,
    [hashToken(token), verified],
  )
  return rows[0] ?? null
}

async function openSession(db: pg.PoolClient | pg.Pool, res: Response, memberId: number, verified: boolean): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const lifetime = verified ? `${SESSION_HOURS} hours` : `${PENDING_MINUTES} minutes`
  await db.query('DELETE FROM team_sessions WHERE expires_at < now()') // ponytail: housekeeping at login, as for shops
  await db.query(`INSERT INTO team_sessions (token_hash, member_id, verified, expires_at) VALUES ($1, $2, $3, now() + $4::interval)`, [
    hashToken(token),
    memberId,
    verified,
    lifetime,
  ])
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: verified ? SESSION_HOURS * 3_600_000 : PENDING_MINUTES * 60_000 })
}

/** The half-open session of someone who typed the right password. Nothing else than the code is allowed with it. */
async function pendingMember(req: Request): Promise<Member> {
  const member = await sessionMember(req, false)
  if (!member) throw new HttpError(401, 'unauthenticated', 'Reconnectez-vous avec votre e-mail et votre mot de passe')
  return member
}

/**
 * Checks a code, once: the window is written only if it comes after the last one used, in one statement,
 * so the same code typed twice, or replayed by someone who saw it, never opens a second session.
 * Five wrong codes lock this member for five minutes, wherever they come from.
 */
async function checkCode(member: Member, code: string): Promise<number> {
  const key = `team-code:${member.id}`
  await assertNotLocked(key)
  const window = member.seed ? matchingWindow(secretOf(member.id, member.seed), code) : null
  const fresh =
    window !== null &&
    (await pool.query('UPDATE team_members SET totp_last_window = $2 WHERE id = $1 AND totp_last_window < $2', [member.id, window])).rowCount
  if (!fresh) {
    await countAttempt(key)
    throw new HttpError(401, 'invalid_code', 'Ce code ne marche pas. Il change toutes les 30 secondes : tapez le nouveau.')
  }
  await forgetAttempts(key)
  return window!
}

/** Password and code are right: the half-open session is thrown away and a new token takes its place. */
async function signIn(req: Request, res: Response, member: Member, action: 'login' | 'two_factor_enabled'): Promise<void> {
  await withTransaction(async (db) => {
    await db.query('DELETE FROM team_sessions WHERE token_hash = $1', [hashToken(readCookie(req.headers.cookie)!)])
    if (action === 'two_factor_enabled') await db.query('UPDATE team_members SET totp_enabled_at = now() WHERE id = $1', [member.id])
    await db.query('UPDATE team_members SET last_login_at = now() WHERE id = $1', [member.id])
    await openSession(db, res, member.id, true)
    const me = { memberId: member.id, fullName: member.fullName, role: member.role }
    const summary = action === 'login' ? 'S’est connecté, double authentification' : 'A activé la double authentification et s’est connecté'
    await audit(db, me, { type: 'login', action, summary })
  })
  res.json({ member: { id: member.id, fullName: member.fullName, role: member.role } })
}

export const teamAuthRouter = Router()

// Compared when the account does not exist, so the answer takes as long and says nothing.
const NOBODY = bcrypt.hashSync(randomBytes(16).toString('hex'), 10)

/** Step 1: e-mail and password. Opens a half session that can do nothing but step 2. */
teamAuthRouter.post('/auth/login', async (req, res) => {
  const { email, password } = z.object({ email: emailSchema, password: z.string().min(1).max(200) }).parse(req.body)
  const key = `team-password:${req.ip}:${hashToken(email)}`
  await assertNotLocked(key)
  const { rows } = await pool.query<{ id: number; fullName: string; role: TeamRole; hash: string | null; status: string; twoFactor: boolean }>(
    `SELECT id, full_name AS "fullName", role, password_hash AS hash, status, totp_enabled_at IS NOT NULL AS "twoFactor"
     FROM team_members WHERE lower(email) = $1`,
    [email],
  )
  const member = rows[0]
  const right = await bcrypt.compare(password, member?.hash ?? NOBODY)
  if (!member?.hash || !right) {
    await countAttempt(key)
    throw new HttpError(401, 'invalid_credentials', 'E-mail ou mot de passe incorrect')
  }
  await forgetAttempts(key)
  if (member.status !== 'active') throw new HttpError(403, 'inactive', 'Ce compte est désactivé')
  await openSession(pool, res, member.id, false)
  res.json({ member: { id: member.id, fullName: member.fullName, role: member.role }, next: member.twoFactor ? 'code' : 'setup' })
})

/** Step 2, the usual one: the code of the authenticator app. */
teamAuthRouter.post('/auth/code', async (req, res) => {
  const member = await pendingMember(req)
  if (!member.twoFactor) throw new HttpError(409, 'two_factor_not_enabled', 'Activez d’abord la double authentification')
  await checkCode(member, codeBody.parse(req.body).code)
  await signIn(req, res, member, 'login')
})

/**
 * Step 2, the first time: a new secret for the app. Refused once the double authentication is on,
 * or the password alone would be enough to put another phone in its place.
 */
teamAuthRouter.post('/auth/two-factor/setup', async (req, res) => {
  const member = await pendingMember(req)
  if (member.twoFactor) throw new HttpError(409, 'two_factor_enabled', 'La double authentification est déjà activée')
  const seed = newSeed()
  await pool.query('UPDATE team_members SET totp_seed = $2, totp_last_window = 0 WHERE id = $1 AND totp_enabled_at IS NULL', [member.id, seed])
  const secret = secretOf(member.id, seed)
  res.json({ uri: otpauthUri(member.email, secret), secret: base32(secret) }) // the secret alone, for typing it in by hand
})

/** The first right code proves the app holds the secret: the double authentication is on, and the member is in. */
teamAuthRouter.post('/auth/two-factor/enable', async (req, res) => {
  const member = await pendingMember(req)
  if (member.twoFactor) throw new HttpError(409, 'two_factor_enabled', 'La double authentification est déjà activée')
  if (!member.seed) throw new HttpError(409, 'two_factor_not_started', 'Scannez d’abord le code avec votre application')
  await checkCode(member, codeBody.parse(req.body).code)
  await signIn(req, res, member, 'two_factor_enabled')
})

teamAuthRouter.delete('/auth/session', async (req, res) => {
  const token = readCookie(req.headers.cookie)
  const member = token ? await sessionMember(req, true) : null
  await withTransaction(async (db) => {
    if (token) await db.query('DELETE FROM team_sessions WHERE token_hash = $1', [hashToken(token)])
    if (member) {
      await audit(
        db,
        { memberId: member.id, fullName: member.fullName, role: member.role },
        { type: 'login', action: 'logout', summary: 'S’est déconnecté' },
      )
    }
  })
  res.clearCookie(COOKIE, cookieOptions)
  res.status(204).end()
})

/** The link of an invitation sets the password, once. Then the member signs in and turns the double authentication on. */
teamAuthRouter.post('/auth/invitation', async (req, res) => {
  const body = z.object({ token: z.string().min(1).max(100), password: passwordSchema }).parse(req.body)
  const hash = await bcrypt.hash(body.password, 10)
  const { rows } = await pool.query<{ email: string }>(
    `UPDATE team_members SET password_hash = $2, invite_hash = NULL, invite_expires_at = NULL
     WHERE invite_hash = $1 AND invite_expires_at > now() AND status = 'active' RETURNING email`,
    [hashToken(body.token), hash],
  )
  if (!rows[0]) throw new HttpError(404, 'invitation_unknown', 'Ce lien d’invitation ne marche plus : demandez-en un nouveau')
  res.json({ email: rows[0].email })
})

/** A new invitation for a member: the link is shown once, to whoever asked for it, and only its hash is kept. */
export async function invite(db: pg.PoolClient | pg.Pool, memberId: number): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString('base64url')
  const { rows } = await db.query<{ expiresAt: string }>(
    `UPDATE team_members SET invite_hash = $2, invite_expires_at = now() + interval '3 days' WHERE id = $1 RETURNING invite_expires_at AS "expiresAt"`,
    [memberId, hashToken(token)],
  )
  return { token, expiresAt: rows[0]!.expiresAt }
}

/**
 * Every route of the console but the sign-in: a full session (password and code), an active account.
 * Role and status are read at each request, so a change takes effect at once.
 */
export const requireTeam: RequestHandler = async (req, res, next) => {
  const member = await sessionMember(req, true)
  if (!member) throw new HttpError(401, 'unauthenticated', 'Connexion requise')
  res.locals.team = { memberId: member.id, fullName: member.fullName, role: member.role } satisfies TeamAuth
  next()
}

export const teamOf = (locals: Record<string, unknown>): TeamAuth => locals.team as TeamAuth

export const requireTeamRight =
  (right: TeamRight): RequestHandler =>
  (_req, res, next) => {
    if (!can(teamOf(res.locals).role, right)) throw new HttpError(403, 'forbidden', 'Votre rôle ne permet pas cette action')
    next()
  }
