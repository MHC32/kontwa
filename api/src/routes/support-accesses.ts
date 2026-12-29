import { Router } from 'express'
import { ROLE_LABELS, type TeamRole } from '../admin/rights.js'
import { authOf, requireRole } from '../auth.js'
import { pool } from '../db/pool.js'

/** The visits to a business, newest first: the owner and the team's card of the business read the same list. */
export async function supportVisits(businessId: number) {
  const { rows } = await pool.query<{ memberRole: TeamRole }>(
    `SELECT a.id, m.full_name AS "memberName", m.role AS "memberRole", a.reason, a.opened_at AS "openedAt",
            least(coalesce(a.closed_at, a.expires_at), a.expires_at) AS "endsAt", a.closed_at AS "closedAt",
            a.closed_at IS NULL AND a.expires_at > now() AS open
     FROM support_accesses a JOIN team_members m ON m.id = a.member_id WHERE a.business_id = $1 ORDER BY a.id DESC LIMIT 100`,
    [businessId],
  )
  return rows.map((a) => ({ ...a, memberRole: ROLE_LABELS[a.memberRole] }))
}

// The owner's side of the support view: who from Kontwa looked at the business, when, for how long and why.

export const supportAccessesRouter = Router()

supportAccessesRouter.get('/support-accesses', requireRole('owner'), async (_req, res) => {
  res.json({ accesses: await supportVisits(authOf(res.locals).businessId) })
})
