import type pg from 'pg'
import { z } from 'zod'
import { HttpError } from './http.js'
import { type LockedProduct, lockProducts, quantitySchema } from './stock.js'

export type Component = { componentId: number; quantity: number }

/** What an item is made of; empty for an ordinary one. Half a unit is allowed: a cocktail takes half a bottle. */
export const componentsSchema = z
  .array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema.refine((q) => q > 0, 'Quantity required') }))
  .max(30)
  .refine((list) => new Set(list.map((c) => c.productId)).size === list.length, 'Duplicate component')

/** What the components of "p" cost together, unknown as soon as one of them is. */
const PARTS_COST = `(SELECT CASE WHEN bool_and(x.cost_cents IS NOT NULL) THEN round(sum(pc.quantity * x.cost_cents))::int END
     FROM product_components pc JOIN products x ON x.id = pc.component_id WHERE pc.product_id = p.id)`
/** The cost of one item "p": of its components when it is put together at the sale, its own for the others, made ahead or bought. */
export const COST = `CASE WHEN NOT p.track_stock AND EXISTS (SELECT 1 FROM product_components WHERE product_id = p.id) THEN ${PARTS_COST}
  ELSE p.cost_cents END`

/** An item made ahead costs what it took to make it. Until the first batch, what its components cost today. */
export async function startCost(db: pg.PoolClient, productId: number): Promise<void> {
  await db.query(`UPDATE products p SET cost_cents = ${PARTS_COST} WHERE id = $1 AND track_stock AND cost_cents IS NULL`, [productId])
}

/**
 * The recipes of these items, by item. An ordinary item is not in the map. An item is either put together at the sale,
 * which takes its components, or made ahead, with a stock of its own: `madeAhead` says which of the two are wanted.
 */
async function recipesOf(db: pg.PoolClient, productIds: number[], madeAhead: boolean): Promise<Map<number, Component[]>> {
  const { rows } = await db.query<{ product_id: number } & Component>(
    `SELECT product_id, component_id AS "componentId", quantity::float AS quantity
     FROM product_components JOIN products p ON p.id = product_id AND p.track_stock = $2 WHERE product_id = ANY($1::int[]) ORDER BY product_id, component_id`,
    [productIds, madeAhead],
  )
  const recipes = new Map<number, Component[]>()
  for (const { product_id, ...component } of rows) recipes.set(product_id, [...(recipes.get(product_id) ?? []), component])
  return recipes
}

/** The items and everything they are made of, locked in one go: two calls could block two sales for good. */
export async function lockWithParts(
  db: pg.PoolClient,
  shelf: { businessId: number; storeId: number },
  productIds: number[],
  madeAhead = false,
): Promise<{ byId: Map<number, LockedProduct>; recipes: Map<number, Component[]> }> {
  const partsOf = (recipes: Map<number, Component[]>) => [...recipes.values()].flat().map((c) => c.componentId)
  const ids = [...productIds, ...partsOf(await recipesOf(db, productIds, madeAhead))]
  const byId = await lockProducts(db, shelf, ids, madeAhead ? 'update' : 'share') // a batch changes the cost of what it makes
  // Read again now that nobody can change it. Changed in between: rare enough to ask the screen to send it again.
  const recipes = await recipesOf(db, productIds, madeAhead)
  if ([...recipes].some(([id, parts]) => byId.has(id) && parts.some((c) => !byId.has(c.componentId)))) {
    throw new HttpError(409, 'recipe_changed', 'La composition d’un article vient de changer : recommencez')
  }
  return { byId, recipes }
}

/** What one composite item costs today; unknown as soon as one component is. */
export function recipeCost(recipe: Component[], byId: Map<number, LockedProduct>): number | null {
  let cost = 0
  for (const c of recipe) {
    const { costCents } = byId.get(c.componentId)!
    if (costCents === null) return null
    cost += costCents * c.quantity
  }
  return Math.round(cost)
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
