import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, authOf, requireRight } from '../auth.js'
import { cell, columnsAt, money, parseCsv, sendCsv } from '../csv.js'
import { createCustomer, customerAddress, customerConflict, customerEmail, customerName, customerNote, customerPhone } from '../customers.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { movePoints } from '../points.js'

// The address book as a spreadsheet: from another till, or taken home. Mounted before /customers/:id.
export const customerFilesRouter = Router()

const COLUMNS = {
  number: 'Numéro',
  fullName: 'Nom',
  phone: 'Téléphone',
  email: 'E-mail',
  address: 'Adresse',
  note: 'Note',
  points: 'Points',
}
type Column = keyof typeof COLUMNS
const MAX_ROWS = 5000
const fields = z.object({ fullName: customerName, phone: customerPhone, email: customerEmail, address: customerAddress, note: customerNote })

// A right of its own weight: the whole list leaves the shop in one file.
customerFilesRouter.get('/customers/export', requireRight('customers'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT c.number, c.full_name, c.phone, c.email, c.address, c.note, c.points,
            (SELECT coalesce(sum(CASE WHEN t.kind = 'sale' THEN t.total_cents ELSE -t.total_cents END), 0)::float
             FROM tickets t WHERE t.customer_id = c.id AND t.status = 'completed') AS spent
     FROM customers c WHERE c.business_id = $1 ORDER BY c.number`,
    [authOf(res.locals).businessId],
  )
  sendCsv(
    res,
    'clients.csv',
    [...Object.values(COLUMNS), 'Achats HTG'],
    rows.map((r) => [
      String(r.number),
      cell(r.full_name),
      cell(r.phone ?? ''), // a quote goes in front of the +, or a spreadsheet would eat it
      cell(r.email ?? ''),
      cell(r.address ?? ''),
      cell(r.note ?? ''),
      String(r.points),
      money(r.spent),
    ]),
  )
})

type Known = { id: number; number: number; fullName: string; phone: string | null; email: string | null; address: string | null; note: string | null }

/** One line of the file over what is known of the person: a column that is not in the file changes nothing. */
async function writeRow(db: pg.PoolClient, me: Auth, read: (column: Column) => string | undefined, known: Map<string, Known>) {
  const number = read('number')
  const before = number ? known.get(number) : undefined
  if (number && !before) throw new HttpError(422, 'unknown_number', `Le numéro ${number} n’existe pas : videz la case pour ajouter un client`)
  const parsed = fields.safeParse({
    fullName: read('fullName') ?? before?.fullName ?? '',
    phone: read('phone') ?? before?.phone,
    email: read('email') ?? before?.email,
    address: read('address') ?? before?.address,
    note: read('note') ?? before?.note,
  })
  if (!parsed.success) {
    const column = String(parsed.error.issues[0]!.path[0]) as Column
    throw new HttpError(422, 'bad_cell', `${COLUMNS[column]} : vide, trop long ou mal écrit`)
  }
  const person = parsed.data
  if (before) {
    await db.query('UPDATE customers SET full_name = $2, phone = $3, email = $4, address = $5, note = $6 WHERE id = $1', [
      before.id,
      person.fullName,
      person.phone ?? null,
      person.email || null,
      person.address || null,
      person.note || null,
    ])
    return 'updated'
  }
  const typed = (read('points') ?? '').replace(/\s/g, '')
  if (!/^\d{0,7}$/.test(typed)) throw new HttpError(422, 'bad_cell', `${COLUMNS.points} : écrire un nombre entier`)
  const id = await createCustomer(db, { businessId: me.businessId, employeeId: me.employeeId, ...person, phone: person.phone ?? null })
  await movePoints(db, {
    kind: 'adjust',
    customerId: id,
    points: Number(typed),
    reason: 'Import du fichier',
    storeId: me.storeId,
    employeeId: me.employeeId,
  })
  return 'created'
}

class Preview extends Error {}

/**
 * Every line or none, like the items: a trial run does the real work, then takes it all back.
 * The points of someone already known are left alone: the file is old as soon as the till sells.
 */
customerFilesRouter.post('/customers/import', requireRight('customers'), async (req, res) => {
  const me = authOf(res.locals)
  const { csv, dryRun } = z.object({ csv: z.string().min(1).max(2_000_000), dryRun: z.boolean() }).parse(req.body)
  const [header, ...lines] = parseCsv(csv)
  const at = columnsAt(header, COLUMNS)
  if (at.fullName < 0) throw new HttpError(422, 'no_name_column', 'La première ligne doit donner les titres des colonnes, dont « Nom »')
  if (!lines.length) throw new HttpError(422, 'empty_file', 'Ce fichier n’a aucun client')
  if (lines.length > MAX_ROWS) throw new HttpError(422, 'too_many_rows', `${MAX_ROWS} clients au plus par fichier`)
  const result = { created: 0, updated: 0, errors: [] as Array<{ line: number; message: string }> }
  await withTransaction(async (db) => {
    const { rows } = await db.query<Known>(
      `SELECT id, number, full_name AS "fullName", phone, email, address, note FROM customers WHERE business_id = $1 ORDER BY id FOR UPDATE`,
      [me.businessId],
    )
    const known = new Map(rows.map((c) => [String(c.number), c]))
    for (const [i, line] of lines.entries()) {
      await db.query('SAVEPOINT line') // one bad line must not hide the next ones
      try {
        result[await writeRow(db, me, (column) => (at[column] < 0 ? undefined : (line[at[column]] ?? '')), known).catch(customerConflict)]++
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await db.query('ROLLBACK TO SAVEPOINT line')
        result.errors.push({ line: i + 2, message: error.message })
      }
    }
    if (dryRun || result.errors.length) throw new Preview()
  }).catch((error) => {
    if (!(error instanceof Preview)) throw error
  })
  res.json({ ...result, saved: !dryRun && !result.errors.length })
})
