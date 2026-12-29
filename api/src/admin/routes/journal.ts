import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../../db/pool.js'
import { fold } from '../audit.js'
import { requireTeamRight } from '../auth.js'

export const journalRouter = Router()

const filters = z.object({
  member: z.coerce.number().int().positive().optional(),
  type: z.enum(['login', 'payment', 'support', 'device', 'team', 'shop']).optional(),
  q: z.string().max(100).optional(),
  days: z.coerce.number().int().min(1).max(366).default(30),
  before: z.coerce.number().int().positive().optional(), // the id of the last line seen: the next page starts below it
})
const PAGE = 100

journalRouter.get('/audit', requireTeamRight('audit.read'), async (req, res) => {
  const f = filters.parse(req.query)
  const { rows } = await pool.query(
    `SELECT a.id::int, a.at, a.member_id AS "memberId", a.member_name AS "memberName", a.member_role AS "memberRole", a.type, a.action,
            a.summary, a.business_id AS "businessId", b.name AS "businessName", a.reason
     FROM team_audit a LEFT JOIN businesses b ON b.id = a.business_id
     WHERE a.at > now() - $1 * interval '1 day'
       AND ($2::int IS NULL OR a.member_id = $2) AND ($3::text IS NULL OR a.type = $3) AND ($4::bigint IS NULL OR a.id < $4)
       AND ($5::text = '' OR fold(concat_ws(' ', a.summary, a.reason, b.name)) LIKE '%' || $5 || '%')
     ORDER BY a.id DESC LIMIT ${PAGE}`,
    [f.days, f.member ?? null, f.type ?? null, f.before ?? null, fold(f.q ?? '').replace(/[\\%_]/g, '\\$&')],
  )
  res.json({ entries: rows, next: rows.length === PAGE ? rows.at(-1)!.id : null })
})
