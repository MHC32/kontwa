import type pg from 'pg'
import { z } from 'zod'
import { HttpError } from './http.js'
import { quantitySchema } from './stock.js'

export type Component = { componentId: number; quantity: number }

/** What an item is made of; empty for an ordinary one. Half a unit is allowed: a cocktail takes half a bottle. */
export const componentsSchema = z
  .array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema.refine((q) => q > 0, 'Quantity required') }))
  .max(30)
  .refine((list) => new Set(list.map((c) => c.productId)).size === list.length, 'Duplicate component')

/** The cost of one composite item ("p"): the sum of its components, unknown as soon as one of them is. Its own cost for the others. */
export const COST = `CASE WHEN EXISTS (SELECT 1 FROM product_components WHERE product_id = p.id) THEN
    (SELECT CASE WHEN bool_and(x.cost_cents IS NOT NULL) THEN round(sum(pc.quantity * x.cost_cents))::int END
     FROM product_components pc JOIN products x ON x.id = pc.component_id WHERE pc.product_id = p.id)
  ELSE p.cost_cents END`

/** The recipes of these items, by item. An ordinary item is not in the map. */
export async function recipesOf(db: pg.PoolClient, productIds: number[]): Promise<Map<number, Component[]>> {
  const { rows } = await db.query<{ product_id: number } & Component>(
    `SELECT product_id, component_id AS "componentId", quantity::float AS quantity FROM product_components
     WHERE product_id = ANY($1::int[]) ORDER BY product_id, component_id`,
    [productIds],
  )
  const recipes = new Map<number, Component[]>()
  for (const { product_id, ...component } of rows) recipes.set(product_id, [...(recipes.get(product_id) ?? []), component])
  return recipes
}

/**
 * Replaces what an item is made of. One level only: a component is never itself composite.
 * ponytail: lift that limit, with a check against cycles, if a kitchen asks for a sauce inside a dish.
 */
export async function setComponents(
  db: pg.PoolClient,
  businessId: number,
  productId: number,
  components: z.infer<typeof componentsSchema>,
): Promise<void> {
  const ids = components.map((c) => c.productId)
  if (ids.length) {
    // The item and its components together, in id order like everything that locks items: two recipes written at once
    // cannot each use the other.
    const { rows } = await db.query<{ id: number; family_id: number | null }>(
      'SELECT id, family_id FROM products WHERE business_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE',
      [businessId, [productId, ...ids]],
    )
    if (rows.length !== ids.length + 1) throw new HttpError(422, 'component_not_found', 'Un des articles de la composition n’existe plus')
    if (rows.find((r) => r.id === productId)?.family_id) {
      throw new HttpError(422, 'variant_not_composite', 'Une variante ne peut pas être composée d’autres articles')
    }
    const { rows: nested } = await db.query<{ name: string }>(
      `SELECT name FROM products p WHERE id = ANY($1::int[]) AND EXISTS (SELECT 1 FROM product_components WHERE product_id = p.id)
       UNION ALL SELECT p.name FROM product_components c JOIN products p ON p.id = c.component_id WHERE c.component_id = $2 LIMIT 1`,
      [ids, productId],
    )
    if (nested[0]) {
      throw new HttpError(422, 'nested_composite', `${nested[0].name} : un article composé ne peut pas entrer dans un autre`)
    }
  }
  await db.query('DELETE FROM product_components WHERE product_id = $1', [productId])
  for (const c of components) {
    await db.query('INSERT INTO product_components (product_id, component_id, quantity) VALUES ($1, $2, $3)', [productId, c.productId, c.quantity])
  }
}

export const times = (perUnit: number, quantity: number) => Math.round(perUnit * quantity * 1000) / 1000
