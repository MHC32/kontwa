import { Router } from 'express'
import { pool } from '../../db/pool.js'
import { requireTeamRight } from '../auth.js'

// What may hinder the shops right now, from what the API already keeps. Nothing here is estimated: what is not measured yet
// is listed as such, so that the console shows a gap rather than a made-up number.

export const healthRouter = Router()

const STUCK_MINUTES = 10 // a mobile payment still waiting for its answer after this long is stuck
const SILENT_DAYS = 2 // a till where nobody typed a PIN for this long

export const NOT_MEASURED = [
  { key: 'api_errors', label: 'Erreurs de l’API', why: 'Les erreurs ne sont écrites que dans le journal du serveur, pas comptées' },
  { key: 'offline_queues', label: 'Ventes pas encore envoyées', why: 'Les caisses ne disent pas encore combien de ventes attendent sur elles' },
  { key: 'notification_failures', label: 'Notifications en échec', why: 'Un envoi raté est écrit dans le journal du serveur, pas gardé' },
  { key: 'moncash_reachability', label: 'MonCash joignable', why: 'Pas de sonde : seuls les paiements en attente le laissent deviner' },
]

healthRouter.get('/health', requireTeamRight('health.read'), async (_req, res) => {
  const [payments, tills] = await Promise.all([
    pool.query<{ stuck: number; stuckShops: number; declined: number; accepted: number; oldestStuckAt: string | null }>(
      `SELECT count(*) FILTER (WHERE status = 'pending' AND created_at < now() - $1 * interval '1 minute')::int AS stuck,
              count(DISTINCT store_id) FILTER (WHERE status = 'pending' AND created_at < now() - $1 * interval '1 minute')::int AS "stuckShops",
              min(created_at) FILTER (WHERE status = 'pending' AND created_at < now() - $1 * interval '1 minute') AS "oldestStuckAt",
              count(*) FILTER (WHERE status = 'declined' AND decided_at > now() - interval '1 day')::int AS declined,
              count(*) FILTER (WHERE status = 'accepted' AND decided_at > now() - interval '1 day')::int AS accepted
       FROM payment_intents WHERE created_at > now() - interval '7 days'`,
      [STUCK_MINUTES],
    ),
    pool.query(
      `SELECT d.id, d.name, b.id AS "businessId", b.name AS "businessName", s.name AS "storeName", d.last_seen_at AS "lastPinAt"
       FROM devices d JOIN stores s ON s.id = d.store_id JOIN businesses b ON b.id = s.business_id
       WHERE d.blocked_at IS NULL AND coalesce(d.last_seen_at, d.created_at) < now() - $1 * interval '1 day'
       ORDER BY coalesce(d.last_seen_at, d.created_at) LIMIT 50`,
      [SILENT_DAYS],
    ),
  ])
  res.json({
    // Mobile money asked by the tills: "stuck" ones are still waiting for the provider's answer.
    mobilePayments: { ...payments.rows[0], stuckAfterMinutes: STUCK_MINUTES },
    // "lastPinAt" is the last PIN typed on it, not the last request: a till left open all day looks quiet.
    silentTills: { afterDays: SILENT_DAYS, tills: tills.rows },
    notMeasured: NOT_MEASURED,
  })
})
