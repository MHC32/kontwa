import type pg from 'pg'
import { z } from 'zod'
import { HttpError } from './http.js'

/** What can be ticked in the form of an item. Table and column names come from here only, never from a request. */
const LINKS = {
  modifier: {
    table: 'product_modifiers',
    column: 'group_id',
    source: 'modifier_groups',
    gone: ['modifier_not_found', 'Un des suppléments choisis n’existe plus'],
  },
  tax: { table: 'product_taxes', column: 'tax_id', source: 'taxes', gone: ['tax_not_found', 'Une des taxes choisies n’existe plus'] },
} as const

export const linkIdsSchema = z
  .array(z.number().int().positive())
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, 'Duplicate id')

/** Every version of an item is ticked alike: a pizza takes extra cheese, and pays the same tax, whatever its size. The item is locked by the caller. */
export async function setLinks(db: pg.PoolClient, kind: keyof typeof LINKS, businessId: number, productId: number, ids: number[]): Promise<void> {
  const { table, column, source, gone } = LINKS[kind]
  const { rowCount } = await db.query(`SELECT 1 FROM ${source} WHERE business_id = $1 AND id = ANY($2::int[])`, [businessId, ids])
  if (rowCount !== ids.length) throw new HttpError(422, gone[0], gone[1])
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM products WHERE business_id = $1
       AND (id = $2 OR family_id = (SELECT family_id FROM products WHERE id = $2 AND business_id = $1))`,
    [businessId, productId],
  )
  const products = rows.map((r) => r.id)
  await db.query(`DELETE FROM ${table} WHERE product_id = ANY($1::int[]) AND NOT ${column} = ANY($2::int[])`, [products, ids])
  await db.query(`INSERT INTO ${table} (product_id, ${column}) SELECT p, l FROM unnest($1::int[]) p, unnest($2::int[]) l ON CONFLICT DO NOTHING`, [
    products,
    ids,
  ])
}
