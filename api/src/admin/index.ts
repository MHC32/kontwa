import { Router } from 'express'
import { HttpError } from '../http.js'
import { checkOrigin, requireTeam, teamAuthRouter, teamOf } from './auth.js'
import { can, ROLE_LABELS, TEAM_RIGHTS, type TeamRight } from './rights.js'
import { businessesRouter } from './routes/businesses.js'
import { devicesRouter } from './routes/devices.js'
import { healthRouter } from './routes/health.js'
import { journalRouter } from './routes/journal.js'
import { paymentsRouter } from './routes/payments.js'
import { requestsRouter } from './routes/requests.js'
import { supportRouter } from './routes/support.js'
import { teamRouter } from './routes/team.js'

/** The API of the Kontwa team console, under /admin. Shops never reach it, and it never falls through to theirs. */
export const adminRouter = Router()

adminRouter.use(checkOrigin, teamAuthRouter)
adminRouter.use(requireTeam)

adminRouter.get('/me', (_req, res) => {
  const me = teamOf(res.locals)
  const rights = (Object.keys(TEAM_RIGHTS) as TeamRight[]).filter((right) => can(me.role, right))
  res.json({ id: me.memberId, fullName: me.fullName, role: me.role, roleLabel: ROLE_LABELS[me.role], rights })
})

/** The table of rights, for the "Équipe et rôles" screen: the same one the API applies. */
adminRouter.get('/rights', (_req, res) => {
  res.json({ roles: ROLE_LABELS, rights: TEAM_RIGHTS })
})

adminRouter.use(journalRouter, teamRouter, businessesRouter, paymentsRouter, requestsRouter, devicesRouter, supportRouter, healthRouter)

adminRouter.use(() => {
  throw new HttpError(404, 'not_found', 'Cette adresse n’existe pas dans la console')
})
