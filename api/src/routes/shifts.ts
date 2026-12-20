import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, approverFor, authOf, outranks, pinSchema, requireRight, requireRole } from '../auth.js'
import { cell, money, sendCsv } from '../csv.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { periodDays, TIMEZONE } from '../period.js'
import { SHIFT_CASH, SHIFT_EXPECTED } from '../shift.js'

export const shiftsRouter = Router()

const id = z.coerce.number().int().positive()
const cents = z.number().int().min(0).max(1_000_000_000)
const openBody = z.object({ clientId: z.uuid(), floatCents: cents })
const moveBody = z.object({
  clientId: z.uuid(),
  amountCents: z
    .number()
    .int()
    .min(-1_000_000_000)
    .max(1_000_000_000)
    .refine((c) => c !== 0, 'Not zero'),
  reason: z.string().trim().min(1).max(200),
  approverPin: pinSchema.optional(),
})
const closeBody = z.object({ countedCents: cents, note: z.string().trim().max(200).optional() })
const filters = z
  .object({ employeeId: id.optional(), from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine((f) => (f.from === undefined) === (f.to === undefined), { message: 'Both days, or none', path: ['to'] })
const pages = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})

/** $1 = shop, then who, and the days the drawer was opened on. */
const LISTED = `s.store_id = $1 AND ($2::int IS NULL OR s.employee_id = $2)
  AND ($3::date IS NULL OR (s.opened_at AT TIME ZONE $5)::date BETWEEN $3 AND $4::date)`
function listed(me: Auth, query: unknown) {
  const { employeeId, from, to } = filters.parse(query)
  if (from && to) periodDays(from, to)
  return [me.storeId, employeeId ?? null, from ?? null, to ?? null, TIMEZONE]
}

const notFound = () => new HttpError(404, 'shift_not_found', 'Session de caisse introuvable')
const reused = () => new HttpError(422, 'client_id_reused', 'Cet identifiant a déjà servi pour une autre opération')
const isManager = (me: Auth) => me.role !== 'seller'

const SHIFT = `s.id, s.employee_id AS "employeeId", e.full_name AS "employeeName", s.opened_at AS "openedAt", s.closed_at AS "closedAt",
  s.float_cents AS "floatCents", coalesce(s.expected_cents, ${SHIFT_EXPECTED}) AS "expectedCents", s.counted_cents AS "countedCents",
  s.counted_cents - s.expected_cents AS "gapCents", s.note, b.full_name AS "closedByName"`
const FROM = `FROM shifts s JOIN employees e ON e.id = s.employee_id LEFT JOIN employees b ON b.id = s.closed_by, ${SHIFT_CASH}`

type Shift = { id: number; employeeId: number; closedAt: Date | null; floatCents: number; countedCents: number | null }

async function readShift(db: pg.Pool | pg.PoolClient, me: Auth, shiftId: number) {
  const { rows } = await db.query<Shift>(
    `SELECT ${SHIFT},
            json_build_object('salesCents', c.sales, 'refundsCents', c.refunds, 'cancelledCents', c.cancelled, 'cardsCents', c.cards,
                              'paidInCents', c.paid_in, 'paidOutCents', c.paid_out) AS cash,
            (SELECT count(*)::int FROM tickets t WHERE t.shift_id = s.id AND t.kind = 'sale' AND t.status = 'completed') AS "saleCount",
            (SELECT coalesce(json_agg(json_build_object('name', m.name, 'kind', m.kind, 'amountCents', m.amount) ORDER BY m.amount DESC, m.name), '[]')
             FROM (SELECT p.method_name AS name, p.kind,
                          sum(CASE WHEN t.kind = 'refund' THEN -p.amount_cents
                                   ELSE coalesce((t.shift_id = s.id)::int, 0) * p.amount_cents - coalesce((t.cancel_shift_id = s.id)::int, 0) * p.amount_cents END)::int AS amount
                   FROM tickets t JOIN payments p ON p.ticket_id = t.id
                   WHERE t.shift_id = s.id OR t.cancel_shift_id = s.id GROUP BY p.method_name, p.kind) m) AS payments,
            (SELECT coalesce(json_agg(json_build_object('id', m.id, 'amountCents', m.amount_cents, 'reason', m.reason, 'createdAt', m.created_at,
                                                        'employeeName', me.full_name, 'approvedByName', ap.full_name) ORDER BY m.id), '[]')
             FROM shift_movements m JOIN employees me ON me.id = m.employee_id LEFT JOIN employees ap ON ap.id = m.approved_by WHERE m.shift_id = s.id) AS movements
     ${FROM} WHERE s.id = $1 AND s.store_id = $2 AND ($3 OR s.employee_id = $4)`,
    [shiftId, me.storeId, isManager(me), me.employeeId],
  )
  const shift = rows[0]
  if (!shift) throw notFound()
  if (isManager(me) || shift.closedAt) return shift
  // The seller counts first: knowing what the till expects, anyone would write that number.
  const { id, employeeId, floatCents, ...rest } = shift as Shift & { openedAt: Date; employeeName: string; movements: unknown; saleCount: number }
  return {
    id,
    employeeId,
    employeeName: rest.employeeName,
    openedAt: rest.openedAt,
    closedAt: null,
    floatCents,
    saleCount: rest.saleCount,
    movements: rest.movements,
  }
}

/** Locks a shift its owner, or a manager, may act on. */
async function lockShift(db: pg.PoolClient, me: Auth, shiftId: number): Promise<{ closed_at: Date | null; counted_cents: number | null }> {
  const { rows } = await db.query<{ employee_id: number; role: Auth['role']; closed_at: Date | null; counted_cents: number | null }>(
    `SELECT s.employee_id, e.role, s.closed_at, s.counted_cents FROM shifts s JOIN employees e ON e.id = s.employee_id
     WHERE s.id = $1 AND s.store_id = $2 FOR UPDATE OF s`,
    [shiftId, me.storeId],
  )
  const shift = rows[0]
  if (!shift || (shift.employee_id !== me.employeeId && !isManager(me))) throw notFound()
  if (shift.employee_id !== me.employeeId && outranks(shift.role, me.role))
    throw new HttpError(403, 'forbidden', 'Cette caisse appartient à un responsable au-dessus de vous')
  return shift
}

shiftsRouter.get('/shifts/current', async (_req, res) => {
  const me = authOf(res.locals)
  const { rows } = await pool.query<{ required: boolean; id: number | null }>(
    `SELECT shift_required AS required, (SELECT id FROM shifts WHERE store_id = $1 AND employee_id = $2 AND closed_at IS NULL) AS id
     FROM stores WHERE id = $1`,
    [me.storeId, me.employeeId],
  )
  const { required, id } = rows[0]!
  res.json({ required, shift: id && (await readShift(pool, me, id)) })
})

shiftsRouter.post('/shifts', async (req, res) => {
  const me = authOf(res.locals)
  const { clientId, floatCents } = openBody.parse(req.body)
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO shifts (store_id, employee_id, client_id, float_cents) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
    [me.storeId, me.employeeId, clientId, floatCents],
  )
  if (rows[0]) {
    res.status(201).json(await readShift(pool, me, rows[0].id))
    return
  }
  // Refused by one of two unique indexes: the same request again, or a second drawer.
  const same = await pool.query<{ id: number; ok: boolean }>(
    'SELECT id, (store_id = $2 AND employee_id = $3 AND float_cents = $4) AS ok FROM shifts WHERE client_id = $1',
    [clientId, me.storeId, me.employeeId, floatCents],
  )
  if (!same.rows[0]) throw new HttpError(409, 'shift_already_open', 'Vous avez déjà une caisse ouverte dans ce magasin')
  if (!same.rows[0].ok) throw reused()
  res.json(await readShift(pool, me, same.rows[0].id))
})

shiftsRouter.post('/shifts/:id/movements', async (req, res) => {
  const me = authOf(res.locals)
  const shiftId = id.parse(req.params.id)
  const { clientId, amountCents, reason, approverPin } = moveBody.parse(req.body)
  const approver = await approverFor(me, 'cash', approverPin)
  const status = await withTransaction(async (db) => {
    const shift = await lockShift(db, me, shiftId)
    const { rows } = await db.query<{ ok: boolean }>('SELECT (shift_id = $2 AND amount_cents = $3) AS ok FROM shift_movements WHERE client_id = $1', [
      clientId,
      shiftId,
      amountCents,
    ])
    if (rows[0]) {
      if (!rows[0].ok) throw reused()
      return 200
    }
    if (shift.closed_at) throw new HttpError(409, 'shift_closed', 'Cette caisse est déjà fermée')
    await db.query(
      'INSERT INTO shift_movements (shift_id, client_id, amount_cents, reason, employee_id, approved_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [shiftId, clientId, amountCents, reason, me.employeeId, approver?.id ?? null],
    )
    return 201
  })
  res.status(status).json(await readShift(pool, me, shiftId))
})

shiftsRouter.post('/shifts/:id/close', async (req, res) => {
  const me = authOf(res.locals)
  const shiftId = id.parse(req.params.id)
  const { countedCents, note } = closeBody.parse(req.body)
  await withTransaction(async (db) => {
    const shift = await lockShift(db, me, shiftId)
    if (shift.closed_at) {
      if (shift.counted_cents === countedCents) return // sent again after a lost answer
      throw new HttpError(409, 'shift_closed', 'Cette caisse est déjà fermée')
    }
    await db.query(
      `UPDATE shifts SET closed_at = now(), closed_by = $2, counted_cents = $3, note = $4,
              expected_cents = (SELECT ${SHIFT_EXPECTED} FROM shifts s, ${SHIFT_CASH} WHERE s.id = $1) WHERE id = $1`,
      [shiftId, me.employeeId, countedCents, note || null],
    )
  })
  res.json(await readShift(pool, me, shiftId))
})

shiftsRouter.get('/shifts/:id', async (req, res) => {
  res.json(await readShift(pool, authOf(res.locals), id.parse(req.params.id)))
})

// Every drawer of the shop, the open ones first.
shiftsRouter.get('/store/shifts', requireRole('manager'), async (req, res) => {
  const params = listed(authOf(res.locals), req.query)
  const { page, limit } = pages.parse(req.query)
  const [shifts, total] = await Promise.all([
    pool.query(
      `SELECT ${SHIFT} ${FROM} WHERE ${LISTED}
       ORDER BY s.closed_at DESC NULLS FIRST, s.id DESC LIMIT $6 OFFSET $7`,
      [...params, limit, (page - 1) * limit],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM shifts s WHERE ${LISTED}`, params),
  ])
  res.json({ shifts: shifts.rows, total: total.rows[0]!.total })
})

// ponytail: the whole list at once; a shop closes a few drawers a day, and the dates narrow it.
shiftsRouter.get('/store/shifts.csv', requireRole('manager'), async (req, res) => {
  type Row = {
    employeeName: string
    opened: string
    closed: string | null
    floatCents: number
    expectedCents: number
    countedCents: number | null
    gapCents: number | null
    note: string | null
    sales: number
    refunds: number
    cancelled: number
    cards: number
    paid_in: number
    paid_out: number
  }
  const { rows } = await pool.query<Row>(
    `SELECT ${SHIFT}, c.*, to_char(s.opened_at AT TIME ZONE $5, 'YYYY-MM-DD HH24:MI') AS opened, to_char(s.closed_at AT TIME ZONE $5, 'YYYY-MM-DD HH24:MI') AS closed
     ${FROM} WHERE ${LISTED} ORDER BY s.opened_at DESC, s.id DESC`,
    listed(authOf(res.locals), req.query),
  )
  const amount = (value: number | null) => (value === null ? '' : money(value))
  sendCsv(
    res,
    'caisses.csv',
    [
      ...['Employé', 'Ouverte', 'Fermée', 'Fond de caisse HTG', 'Ventes en espèces HTG', 'Remboursements HTG', 'Ventes annulées HTG'],
      ...['Cartes du magasin HTG', 'Entrées HTG', 'Sorties HTG', 'Attendu HTG', 'Compté HTG', 'Écart HTG', 'Note'],
    ],
    rows.map((r) => [
      cell(r.employeeName),
      r.opened,
      r.closed ?? '',
      ...[r.floatCents, r.sales, r.refunds, r.cancelled, r.cards, r.paid_in, r.paid_out, r.expectedCents, r.countedCents, r.gapCents].map(amount),
      cell(r.note ?? ''),
    ]),
  )
})

shiftsRouter.get('/settings/shifts', requireRole('manager'), async (_req, res) => {
  const { rows } = await pool.query('SELECT shift_required AS required FROM stores WHERE id = $1', [authOf(res.locals).storeId])
  res.json(rows[0])
})

shiftsRouter.put('/settings/shifts', requireRight('settings'), async (req, res) => {
  const { required } = z.object({ required: z.boolean() }).parse(req.body)
  await pool.query('UPDATE stores SET shift_required = $2 WHERE id = $1', [authOf(res.locals).storeId, required])
  res.json({ required })
})
