import { Router } from 'express'
import { z } from 'zod'
import { emailSchema } from '../../auth.js'
import { pool, withTransaction } from '../../db/pool.js'
import { HttpError, wordConflict } from '../../http.js'
import { audit } from '../audit.js'
import { invite, reasonSchema, requireTeamRight, teamOf } from '../auth.js'
import { ROLE_LABELS } from '../rights.js'

export const teamRouter = Router()

// Founders are made and repaired by a server command only (founder.ts): the console never gives nor takes that seat.
const staffRole = z.enum(['billing', 'support', 'tech'])
const id = z.coerce.number().int().positive()
const conflict = wordConflict({ team_members_email_key: ['email_taken', 'Cet e-mail a déjà un compte dans l’équipe'] })

teamRouter.get('/team', requireTeamRight('team.manage'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, full_name AS "fullName", email, role, status, totp_enabled_at IS NOT NULL AS "twoFactor",
            password_hash IS NULL AS invited, last_login_at AS "lastLoginAt"
     FROM team_members ORDER BY founder_seat NULLS LAST, id`,
  )
  res.json({ members: rows })
})

/** The link is given once, to the founder who invites: they pass it on. The account stays shut until the code is set up. */
teamRouter.post('/team', requireTeamRight('team.manage'), async (req, res) => {
  const me = teamOf(res.locals)
  const body = z.object({ email: emailSchema, fullName: z.string().trim().min(1).max(80), role: staffRole }).parse(req.body)
  const answer = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number }>('INSERT INTO team_members (email, full_name, role) VALUES ($1, $2, $3) RETURNING id', [
      body.email,
      body.fullName,
      body.role,
    ])
    const invitation = await invite(db, rows[0]!.id)
    await audit(db, me, { type: 'team', action: 'member.invited', summary: `A invité ${body.email}, ${ROLE_LABELS[body.role]}` })
    return { id: rows[0]!.id, invitation }
  }).catch(conflict)
  res.status(201).json(answer)
})

/** Change a role or close an account, with a reason. A closed account loses its sessions at once. */
teamRouter.put('/team/:id', requireTeamRight('team.manage'), async (req, res) => {
  const me = teamOf(res.locals)
  const body = z.object({ role: staffRole.optional(), active: z.boolean().optional(), reason: reasonSchema }).parse(req.body)
  const target = id.parse(req.params.id)
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ fullName: string; role: string; status: string }>(
      `SELECT full_name AS "fullName", role, status FROM team_members WHERE id = $1 FOR UPDATE`,
      [target],
    )
    const member = rows[0]
    if (!member) throw new HttpError(404, 'member_not_found', 'Ce membre n’existe pas')
    if (member.role === 'founder') throw new HttpError(403, 'founder_untouchable', 'Un fondateur ne se modifie pas depuis la console')
    const role = body.role ?? member.role
    const status = body.active === undefined ? member.status : body.active ? 'active' : 'inactive'
    await db.query('UPDATE team_members SET role = $2, status = $3 WHERE id = $1', [target, role, status])
    if (status === 'inactive') await db.query('DELETE FROM team_sessions WHERE member_id = $1', [target])
    const changes = [
      role !== member.role && `rôle ${ROLE_LABELS[role as keyof typeof ROLE_LABELS]}`,
      status !== member.status && (status === 'active' ? 'compte réactivé' : 'compte fermé'),
    ].filter(Boolean)
    if (changes.length) {
      await audit(db, me, {
        type: 'team',
        action: 'member.changed',
        summary: `A modifié ${member.fullName} : ${changes.join(', ')}`,
        reason: body.reason,
      })
    }
  })
  res.status(204).end()
})

/** A lost phone or password: both start again from a new invitation, and every open session ends. */
teamRouter.post('/team/:id/reset', requireTeamRight('team.manage'), async (req, res) => {
  const me = teamOf(res.locals)
  const { reason } = z.object({ reason: reasonSchema }).parse(req.body)
  const target = id.parse(req.params.id)
  const invitation = await withTransaction(async (db) => {
    const { rows } = await db.query<{ fullName: string }>(
      `UPDATE team_members SET password_hash = NULL, totp_seed = NULL, totp_enabled_at = NULL, totp_last_window = 0
       WHERE id = $1 AND role <> 'founder' RETURNING full_name AS "fullName"`,
      [target],
    )
    if (!rows[0]) throw new HttpError(404, 'member_not_found', 'Ce membre n’existe pas, ou c’est un fondateur')
    await db.query('DELETE FROM team_sessions WHERE member_id = $1', [target])
    await audit(db, me, {
      type: 'team',
      action: 'member.reset',
      summary: `A remis à zéro le mot de passe et la double authentification de ${rows[0].fullName}`,
      reason,
    })
    return invite(db, target)
  })
  res.json({ invitation })
})
