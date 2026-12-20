import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, authOf, outranks, type Role, requireRight } from '../auth.js'
import { cell, sendCsv } from '../csv.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { periodDays, TIMEZONE } from '../period.js'

// Hours worked. Each person clocks in and out for themselves at the till, under their own PIN; a manager corrects
// what was forgotten, for the people below them only: nobody writes their own hours.
export const timecardsRouter = Router()

const id = z.coerce.number().int().positive()
const reason = z.string().trim().min(1).max(200)
const MAX_HOURS = 24
/** Both ends known, and a day at most: a longer card is a forgotten exit, not work. */
const hours = { inAt: z.iso.datetime({ offset: true }), outAt: z.iso.datetime({ offset: true }) }
const ordered = (c: { inAt: string; outAt: string }) => {
  const length = Date.parse(c.outAt) - Date.parse(c.inAt)
  return length > 0 && length <= MAX_HOURS * 3_600_000 && Date.parse(c.outAt) <= Date.now() + 60_000 // a phone's clock drifts
}
const BAD_HOURS = { message: `The end after the start, ${MAX_HOURS} hours at most, not in the future`, path: ['outAt'] }
const addBody = z.object({ employeeId: id, reason, ...hours }).refine(ordered, BAD_HOURS)
const changeBody = z.object({ reason, ...hours }).refine(ordered, BAD_HOURS)
const listQuery = z.object({ from: z.iso.date(), to: z.iso.date(), employeeId: id.optional() })

const MINUTES = `floor(extract(epoch FROM coalesce(c.out_at, now()) - c.in_at) / 60)::int`
const notFound = () => new HttpError(404, 'timecard_not_found', 'Pointage introuvable')

async function myCard(me: Auth) {
  const { rows } = await pool.query<{ open: { id: number; inAt: Date; storeName: string } | null; todayMinutes: number }>(
    `SELECT (SELECT json_build_object('id', c.id, 'inAt', c.in_at, 'storeName', s.name) FROM timecards c JOIN stores s ON s.id = c.store_id
             WHERE c.employee_id = $1 AND c.out_at IS NULL AND c.removed_at IS NULL) AS open,
            (SELECT coalesce(sum(${MINUTES}), 0)::int FROM timecards c WHERE c.employee_id = $1 AND c.removed_at IS NULL
               AND (c.in_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date) AS "todayMinutes"`,
    [me.employeeId, TIMEZONE],
  )
  return rows[0]!
}

timecardsRouter.get('/timecards/mine', async (_req, res) => {
  res.json(await myCard(authOf(res.locals)))
})

// Pressed twice, or sent again after a lost answer: the card already open is the answer.
timecardsRouter.post('/timecards/in', async (_req, res) => {
  const me = authOf(res.locals)
  await pool.query('INSERT INTO timecards (store_id, employee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me.storeId, me.employeeId])
  res.json(await myCard(me))
})

// Wherever the card was opened: someone who changed shops during the day still closes it.
timecardsRouter.post('/timecards/out', async (_req, res) => {
  const me = authOf(res.locals)
  // A second at least: the table refuses a card that ends when it starts.
  await pool.query(
    `UPDATE timecards SET out_at = greatest(now(), in_at + interval '1 second') WHERE employee_id = $1 AND out_at IS NULL AND removed_at IS NULL`,
    [me.employeeId],
  )
  res.json(await myCard(me))
})

// A card belongs to the day it starts on: a night's work is one line, not two halves.
const LISTED = `c.store_id = $1 AND c.removed_at IS NULL AND (c.in_at AT TIME ZONE $5)::date BETWEEN $2::date AND $3::date
  AND ($4::int IS NULL OR c.employee_id = $4)`
function listed(me: Auth, query: unknown) {
  const { from, to, employeeId } = listQuery.parse(query)
  periodDays(from, to)
  return [me.storeId, from, to, employeeId ?? null, TIMEZONE]
}
const EDITS = `(SELECT coalesce(json_agg(json_build_object('kind', x.kind, 'reason', x.reason, 'byName', b.full_name, 'createdAt', x.created_at,
                                                          'oldInAt', x.old_in_at, 'oldOutAt', x.old_out_at) ORDER BY x.id), '[]')
                FROM timecard_edits x JOIN employees b ON b.id = x.employee_id WHERE x.timecard_id = c.id)`

// ponytail: the whole period at once; a team of ten clocks in three hundred times a month.
timecardsRouter.get('/store/timecards', requireRight('team'), async (req, res) => {
  const me = authOf(res.locals)
  const { rows } = await pool.query<{ employeeId: number; role: Role; employeeName: string; minutes: number; outAt: Date | null }>(
    `SELECT c.id, c.employee_id AS "employeeId", e.full_name AS "employeeName", e.role, c.in_at AS "inAt", c.out_at AS "outAt",
            to_char(c.in_at AT TIME ZONE $5, 'YYYY-MM-DD') AS day, ${MINUTES} AS minutes, ${EDITS} AS edits
     FROM timecards c JOIN employees e ON e.id = c.employee_id WHERE ${LISTED} ORDER BY c.in_at DESC, c.id DESC`,
    listed(me, req.query),
  )
  const people = new Map<number, { employeeId: number; employeeName: string; minutes: number; cards: number; here: boolean }>()
  for (const { employeeId, employeeName, minutes, outAt } of rows) {
    const person = people.get(employeeId) ?? { employeeId, employeeName, minutes: 0, cards: 0, here: false }
    people.set(employeeId, { ...person, minutes: person.minutes + minutes, cards: person.cards + 1, here: person.here || outAt === null })
  }
  res.json({
    timecards: rows.map(({ role, ...card }) => ({ ...card, editable: mayCorrect(me, { id: card.employeeId, role }) })),
    people: [...people.values()].sort((a, b) => b.minutes - a.minutes),
  })
})

timecardsRouter.get('/store/timecards.csv', requireRight('team'), async (req, res) => {
  const { rows } = await pool.query<{ name: string; day: string; start: string; end: string | null; minutes: number; corrected: boolean }>(
    `SELECT e.full_name AS name, to_char(c.in_at AT TIME ZONE $5, 'YYYY-MM-DD') AS day, to_char(c.in_at AT TIME ZONE $5, 'HH24:MI') AS start,
            to_char(c.out_at AT TIME ZONE $5, 'YYYY-MM-DD HH24:MI') AS end, ${MINUTES} AS minutes,
            EXISTS (SELECT 1 FROM timecard_edits x WHERE x.timecard_id = c.id) AS corrected
     FROM timecards c JOIN employees e ON e.id = c.employee_id WHERE ${LISTED} ORDER BY lower(e.full_name), c.in_at, c.id`,
    listed(authOf(res.locals), req.query),
  )
  sendCsv(
    res,
    'heures.csv',
    ['Employé', 'Jour', 'Arrivée', 'Départ', 'Heures', 'Corrigé'],
    // Hours with a decimal comma, so a spreadsheet adds them up. A card still open has no figure yet.
    rows.map((r) => [
      cell(r.name),
      r.day,
      r.start,
      r.end ?? '',
      r.end ? (r.minutes / 60).toFixed(2).replace('.', ',') : '',
      r.corrected ? 'oui' : '',
    ]),
  )
})

/** The owner answers to nobody; everyone else is corrected by someone above them. */
const mayCorrect = (me: Auth, person: { id: number; role: Role }) =>
  me.role === 'owner' || (person.id !== me.employeeId && outranks(me.role, person.role))

/** Locks the person, so two corrections at once cannot leave two cards on the same hours. */
async function lockPerson(db: pg.PoolClient, me: Auth, employeeId: number) {
  const { rows } = await db.query<{ id: number; role: Role }>(
    `SELECT e.id, e.role FROM employees e WHERE e.id = $1 AND e.business_id = $2
       AND (e.role = 'owner' OR EXISTS (SELECT 1 FROM employee_stores es WHERE es.employee_id = e.id AND es.store_id = $3)
            OR EXISTS (SELECT 1 FROM timecards c WHERE c.employee_id = e.id AND c.store_id = $3)) FOR UPDATE`,
    [employeeId, me.businessId, me.storeId],
  )
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Employé introuvable')
  if (!mayCorrect(me, rows[0])) throw new HttpError(403, 'own_hours', 'Seule une personne au-dessus peut corriger ces heures')
}

async function assertFree(db: pg.PoolClient, employeeId: number, card: { inAt: string; outAt: string }, except: number | null) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM timecards WHERE employee_id = $1 AND removed_at IS NULL AND id IS DISTINCT FROM $4
       AND in_at < $3::timestamptz AND coalesce(out_at, 'infinity') > $2::timestamptz`,
    [employeeId, card.inAt, card.outAt, except],
  )
  if (rowCount) throw new HttpError(409, 'timecard_overlap', 'Cette personne a déjà un pointage sur ces heures')
}

timecardsRouter.post('/store/timecards', requireRight('team'), async (req, res) => {
  const me = authOf(res.locals)
  const card = addBody.parse(req.body)
  const created = await withTransaction(async (db) => {
    await lockPerson(db, me, card.employeeId)
    await assertFree(db, card.employeeId, card, null)
    const { rows } = await db.query<{ id: number }>(
      'INSERT INTO timecards (store_id, employee_id, in_at, out_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [me.storeId, card.employeeId, card.inAt, card.outAt],
    )
    await db.query(`INSERT INTO timecard_edits (timecard_id, employee_id, kind, reason) VALUES ($1, $2, 'added', $3)`, [
      rows[0]!.id,
      me.employeeId,
      card.reason,
    ])
    return rows[0]!
  })
  res.status(201).json(created)
})

/** Reads the card of this shop and keeps a copy of its hours before they change. */
async function correct(
  me: Auth,
  cardId: number,
  kind: 'changed' | 'removed',
  why: string,
  write: (db: pg.PoolClient, employeeId: number) => Promise<unknown>,
) {
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ employee_id: number }>('SELECT employee_id FROM timecards WHERE id = $1 AND store_id = $2', [
      cardId,
      me.storeId,
    ])
    if (!rows[0]) throw notFound()
    await lockPerson(db, me, rows[0].employee_id)
    const { rowCount } = await db.query(
      `INSERT INTO timecard_edits (timecard_id, employee_id, kind, reason, old_in_at, old_out_at)
       SELECT id, $2, $3, $4, in_at, out_at FROM timecards WHERE id = $1 AND removed_at IS NULL`,
      [cardId, me.employeeId, kind, why],
    )
    if (!rowCount) throw notFound()
    await write(db, rows[0].employee_id)
  })
}

timecardsRouter.put('/store/timecards/:id', requireRight('team'), async (req, res) => {
  const cardId = id.parse(req.params.id)
  const card = changeBody.parse(req.body)
  await correct(authOf(res.locals), cardId, 'changed', card.reason, async (db, employeeId) => {
    await assertFree(db, employeeId, card, cardId)
    await db.query('UPDATE timecards SET in_at = $2, out_at = $3 WHERE id = $1', [cardId, card.inAt, card.outAt])
  })
  res.status(204).end()
})

// Not erased: it leaves the list and the totals, and its history stays.
timecardsRouter.post('/store/timecards/:id/remove', requireRight('team'), async (req, res) => {
  const cardId = id.parse(req.params.id)
  const { reason: why } = z.object({ reason }).parse(req.body)
  await correct(authOf(res.locals), cardId, 'removed', why, (db) => db.query('UPDATE timecards SET removed_at = now() WHERE id = $1', [cardId]))
  res.status(204).end()
})
