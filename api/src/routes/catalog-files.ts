import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { type Auth, authOf, requireRight } from '../auth.js'
import { COST } from '../components.js'
import { cell, columnsAt, money, parseCsv, plain, sendCsv } from '../csv.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'
import { addItems, assertFavorites, assertNeverSold, catalogConflict, favoriteSet, itemFields, wholeUnits } from './catalog.js'

// The whole catalog as a spreadsheet: taken out, changed, and put back.
export const catalogFilesRouter = Router()

const COLUMNS = {
  code: 'Code',
  name: 'Nom',
  category: 'Catégorie',
  sku: 'Référence',
  barcode: 'Code-barres',
  soldBy: 'Vendu',
  price: 'Prix HTG',
  cost: 'Coût HTG',
  trackStock: 'Suivre le stock',
  stock: 'Stock',
  lowStockAt: 'Alerte',
  idealStock: 'Quantité idéale',
  description: 'Description',
  favorite: 'Favori', // in this shop, like the stock and the alert
}
type Column = keyof typeof COLUMNS
const MAX_ROWS = 2000
const NEW_CATEGORY = '#6b7280'

catalogFilesRouter.get('/store/products/export', requireRight('items'), async (_req, res) => {
  const { storeId } = authOf(res.locals)
  const { rows } = await pool.query(
    `SELECT p.id, p.name, c.name AS category, p.sku, p.barcode, p.sold_by, p.price_cents, ${COST} AS cost_cents, p.track_stock,
            sp.stock::float AS stock, sp.low_stock_at::float AS low, sp.ideal_stock::float AS ideal, p.description, sp.favorite
     FROM products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $1 LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.archived_at IS NULL ORDER BY c.name NULLS LAST, lower(p.name), p.id`,
    [storeId],
  )
  const quantity = (n: number | null) => (n === null ? '' : String(n).replace('.', ','))
  sendCsv(
    res,
    'articles.csv',
    Object.values(COLUMNS),
    rows.map((r) => [
      String(r.id),
      cell(r.name),
      cell(r.category ?? ''),
      cell(r.sku ?? ''),
      cell(r.barcode ?? ''),
      r.sold_by === 'weight' ? 'kg' : 'unité',
      r.price_cents === null ? '' : money(r.price_cents),
      r.cost_cents === null ? '' : money(r.cost_cents),
      r.track_stock ? 'oui' : 'non',
      r.track_stock ? quantity(r.stock) : '',
      quantity(r.low),
      quantity(r.ideal),
      cell(r.description ?? ''),
      r.favorite ? 'oui' : 'non',
    ]),
  )
})

/** "1 250,50", "1250.5" and "" (none). Anything else is refused, never guessed. */
function number(text: string, label: string): number | null {
  const digits = text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (digits === '') return null
  if (!/^\d+(\.\d+)?$/.test(digits)) throw new HttpError(422, 'bad_cell', `${label} : « ${text} » n’est pas un nombre`)
  return Number(digits)
}
function yesOrNo(text: string, label: string): boolean {
  if (['oui', 'o', 'yes', 'y', 'x', 'vrai', 'wi'].includes(plain(text)) || text === '1') return true
  if (['non', 'n', 'no', 'faux'].includes(plain(text)) || text === '0') return false
  throw new HttpError(422, 'bad_cell', `${label} : écrire oui ou non`)
}
function unit(text: string): 'unit' | 'weight' {
  if (['kg', 'kilo', 'poids', 'aupoids', 'weight'].includes(plain(text))) return 'weight'
  if (['', 'unite', 'alunite', 'piece', 'unit'].includes(plain(text))) return 'unit'
  throw new HttpError(422, 'bad_cell', `${COLUMNS.soldBy} : écrire unité ou kg`)
}

type Known = {
  id: number
  name: string
  categoryId: number | null
  priceCents: number | null
  costCents: number | null
  soldBy: 'unit' | 'weight'
  sku: string | null
  barcode: string | null
  trackStock: boolean
  lowStockAt: number | null
  idealStock: number | null
  description: string | null
  favorite: boolean
  familyId: number | null
  composite: boolean
}
const FIELD_NAMES: Record<string, string> = { name: COLUMNS.name, priceCents: COLUMNS.price, sku: COLUMNS.sku, barcode: COLUMNS.barcode }

/** One line of the file over what is known of the item: a column that is not in the file changes nothing. */
async function writeRow(db: pg.PoolClient, me: Auth, read: (column: Column) => string | undefined, known: Known[], categories: Map<string, number>) {
  const [code, sku, barcode] = [read('code'), read('sku'), read('barcode')]
  const before = code
    ? known.find((k) => String(k.id) === code)
    : (known.find((k) => sku && k.sku?.toLowerCase() === sku.toLowerCase()) ?? known.find((k) => barcode && k.barcode === barcode))
  if (code && !before) throw new HttpError(422, 'unknown_code', `Le code ${code} n’existe pas : videz la case pour créer un article`)

  const value = <T>(column: Column, parse: (text: string) => T, otherwise: T): T => {
    const text = read(column)
    return text === undefined ? otherwise : parse(text)
  }
  const cents = (label: string) => (text: string) => {
    const htg = number(text, label)
    return htg === null ? null : Math.round(htg * 100)
  }
  const categoryId = async (text: string) => {
    if (!text) return null
    const found = categories.get(text.toLowerCase())
    if (found) return found
    const { rows } = await db.query<{ id: number }>('INSERT INTO categories (business_id, name, color) VALUES ($1, $2, $3) RETURNING id', [
      me.businessId,
      z.string().max(40, 'Catégorie trop longue').parse(text),
      NEW_CATEGORY,
    ])
    categories.set(text.toLowerCase(), rows[0]!.id)
    return rows[0]!.id
  }
  // The name, the shelf and the unit of a version are its family's, and what a composite item costs comes from its components.
  const fixed = before?.familyId != null
  const parsed = itemFields.safeParse({
    name: fixed ? before.name : value('name', (t) => t, before?.name ?? ''),
    categoryId: fixed ? before.categoryId : await value('category', categoryId, Promise.resolve(before?.categoryId ?? null)),
    priceCents: value('price', cents(COLUMNS.price), before?.priceCents ?? null),
    costCents: before?.composite ? before.costCents : value('cost', cents(COLUMNS.cost), before?.costCents ?? null),
    soldBy: fixed || before?.composite ? before!.soldBy : value('soldBy', unit, before?.soldBy ?? 'unit'),
    sku: value('sku', (t) => t, before?.sku ?? null),
    barcode: value('barcode', (t) => t, before?.barcode ?? null),
    trackStock:
      fixed || before?.composite
        ? before!.trackStock
        : value('trackStock', (t) => t === '' || yesOrNo(t, COLUMNS.trackStock), before?.trackStock ?? true),
    lowStockAt: value('lowStockAt', (t) => number(t, COLUMNS.lowStockAt), before?.lowStockAt ?? null),
    idealStock: value('idealStock', (t) => number(t, COLUMNS.idealStock), before?.idealStock ?? null),
    description: value('description', (t) => t, before?.description ?? null),
    favorite: value('favorite', (t) => t !== '' && yesOrNo(t, COLUMNS.favorite), before?.favorite ?? false),
  })
  if (!parsed.success) {
    const [field] = parsed.error.issues[0]!.path
    throw new HttpError(422, 'bad_cell', `${FIELD_NAMES[String(field)] ?? 'Une case'} : vide, trop long ou hors limite`)
  }
  const item = parsed.data
  const stock = before ? 0 : (value('stock', (t) => number(t, COLUMNS.stock), 0) ?? 0)
  if (!wholeUnits({ ...item, stock }))
    throw new HttpError(422, 'quantity_not_whole', 'Cet article se compte à l’unité : pas de virgule dans le stock')
  if (!before) {
    await addItems(db, me, [{ ...item, stock: item.trackStock ? Math.round(stock * 1000) / 1000 : 0 }])
    return 'created'
  }
  if (item.soldBy !== before.soldBy) await assertNeverSold(db, [before.id])
  await db.query(
    `UPDATE products SET name = $2, category_id = $3, price_cents = $4, cost_cents = $5, sold_by = $6, sku = $7, barcode = $8, track_stock = $9,
            description = $10 WHERE id = $1`,
    [before.id, item.name, item.categoryId, item.priceCents, item.costCents, item.soldBy, item.sku, item.barcode, item.trackStock, item.description],
  )
  await db.query(
    `UPDATE store_products sp SET low_stock_at = $3, ideal_stock = $4, ${favoriteSet(5)}
     FROM products p WHERE p.id = sp.product_id AND sp.store_id = $1 AND sp.product_id = $2`,
    [me.storeId, before.id, item.lowStockAt, item.idealStock, item.favorite],
  )
  return 'updated'
}

/** Digits 1 to 12 of an EAN-13, and the last one that checks them. */
export function ean13(twelve: string): string {
  const sum = [...twelve].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  return `${twelve}${(10 - (sum % 10)) % 10}`
}

const barcodesBody = z.object({ productIds: z.array(z.number().int().positive()).min(1).max(500) })

// Codes starting with 2 are kept by the standard for a shop's own use: they can never be those of a real brand.
catalogFilesRouter.post('/store/products/barcodes', requireRight('items'), async (req, res) => {
  const { businessId } = authOf(res.locals)
  const { productIds } = barcodesBody.parse(req.body)
  const products = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: number; barcode: string | null }>(
      'SELECT id, barcode FROM products WHERE business_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE',
      [businessId, productIds],
    )
    for (const p of rows) {
      if (p.barcode) continue // printed on the box already
      p.barcode = ean13(`29${String(p.id).padStart(10, '0')}`)
      await db.query('UPDATE products SET barcode = $2 WHERE id = $1', [p.id, p.barcode])
    }
    return rows
  }).catch(catalogConflict)
  res.json({ products })
})

class Preview extends Error {}
const importBody = z.object({ csv: z.string().min(1).max(2_000_000), dryRun: z.boolean() })

/**
 * Every line or none. A trial run does the real work and then takes it all back, so what it announces is what will happen.
 * The stock of an item already there is left alone: the file is old as soon as the till sells, a count is the way to correct it.
 */
catalogFilesRouter.post('/store/products/import', requireRight('items'), async (req, res) => {
  const me = authOf(res.locals)
  const { csv, dryRun } = importBody.parse(req.body)
  const [header, ...lines] = parseCsv(csv)
  const at = columnsAt(header, COLUMNS)
  if (at.name < 0) throw new HttpError(422, 'no_name_column', 'La première ligne doit donner les titres des colonnes, dont « Nom »')
  if (!lines.length) throw new HttpError(422, 'empty_file', 'Ce fichier n’a aucun article')
  if (lines.length > MAX_ROWS) throw new HttpError(422, 'too_many_rows', `${MAX_ROWS} articles au plus par fichier`)

  const result = { created: 0, updated: 0, errors: [] as Array<{ line: number; message: string }> }
  await withTransaction(async (db) => {
    await db.query('SELECT 1 FROM businesses WHERE id = $1 FOR SHARE', [me.businessId]) // before the items, like a new item does
    // ponytail: the whole catalog is held while the file is read; by lots of a hundred if a big shop feels it at the till.
    const { rows: known } = await db.query<Known>(
      `SELECT p.id, p.name, p.category_id AS "categoryId", p.price_cents AS "priceCents", p.cost_cents AS "costCents", p.sold_by AS "soldBy",
              p.sku, p.barcode, p.track_stock AS "trackStock", sp.low_stock_at::float AS "lowStockAt", sp.ideal_stock::float AS "idealStock", p.description, sp.favorite, p.family_id AS "familyId",
              EXISTS (SELECT 1 FROM product_components pc WHERE pc.product_id = p.id) AS composite
       FROM products p JOIN store_products sp ON sp.product_id = p.id AND sp.store_id = $2 WHERE p.business_id = $1 ORDER BY p.id FOR UPDATE OF p`,
      [me.businessId, me.storeId],
    )
    const { rows } = await db.query<{ id: number; name: string }>('SELECT id, lower(name) AS name FROM categories WHERE business_id = $1', [
      me.businessId,
    ])
    const categories = new Map(rows.map((c) => [c.name, c.id]))
    for (const [i, line] of lines.entries()) {
      await db.query('SAVEPOINT line') // one bad line must not hide the next ones
      const shelves = new Map(categories)
      try {
        result[
          await writeRow(db, me, (column) => (at[column] < 0 ? undefined : (line[at[column]] ?? '')), known, categories).catch(catalogConflict)
        ]++
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await db.query('ROLLBACK TO SAVEPOINT line')
        categories.clear()
        for (const [name, id] of shelves) categories.set(name, id)
        result.errors.push({ line: i + 2, message: error.message })
      }
    }
    // Counted once the whole file is read: a line may take a place another one gives back further down.
    if (at.favorite >= 0 && !result.errors.length) await assertFavorites(db, me.storeId)
    if (dryRun || result.errors.length) throw new Preview()
  }).catch((error) => {
    if (!(error instanceof Preview)) throw error
  })
  res.json({ ...result, saved: !dryRun && !result.errors.length })
})
