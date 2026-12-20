import type pg from 'pg'
import { HttpError } from './http.js'

export type ChosenOption = { id: number; groupName: string; name: string; priceCents: number }

/** Which questions the till asks for an item ("p"). */
export const MODIFIER_IDS = `(SELECT coalesce(json_agg(group_id ORDER BY group_id), '[]') FROM product_modifiers WHERE product_id = p.id)`

/** What was chosen on a line ("i"), for the receipt. */
export const LINE_OPTIONS = `(SELECT coalesce(json_agg(json_build_object('id', o.option_id, 'name', o.name, 'priceCents', o.price_cents) ORDER BY o.id), '[]')
  FROM ticket_item_options o WHERE o.line_id = i.id)`

type Offer = {
  productId: number
  groupName: string
  required: boolean
  multiple: boolean
  options: Array<Omit<ChosenOption, 'groupName'>>
}

/**
 * The options of each line, checked against what its item really offers: a till cannot invent one, forget a required
 * choice, or take two where only one is allowed. The price always comes from here, never from the till.
 */
export async function readOptions(
  db: pg.PoolClient,
  lines: Array<{ productId: number; optionIds: number[] }>,
  nameOf: (productId: number) => string,
): Promise<ChosenOption[][]> {
  const { rows: offers } = await db.query<Offer>(
    `SELECT pm.product_id AS "productId", g.name AS "groupName", g.required, g.multiple,
            (SELECT coalesce(json_agg(json_build_object('id', o.id, 'name', o.name, 'priceCents', o.price_cents) ORDER BY o.position), '[]')
             FROM modifier_options o WHERE o.group_id = g.id) AS options
     FROM product_modifiers pm JOIN modifier_groups g ON g.id = pm.group_id WHERE pm.product_id = ANY($1::int[]) ORDER BY g.id`,
    [lines.map((l) => l.productId)],
  )
  return lines.map(({ productId, optionIds }) => {
    const left = new Set(optionIds)
    const chosen = offers
      .filter((offer) => offer.productId === productId)
      .flatMap(({ groupName, required, multiple, options }) => {
        const taken = options.filter((o) => left.delete(o.id))
        if (required && !taken.length) throw new HttpError(422, 'option_required', `${nameOf(productId)} : choisir « ${groupName} »`)
        if (!multiple && taken.length > 1) throw new HttpError(422, 'one_option_only', `${nameOf(productId)} : un seul choix pour « ${groupName} »`)
        return taken.map((o) => ({ ...o, groupName }))
      })
    if (left.size) throw new HttpError(422, 'option_not_found', `${nameOf(productId)} : ce supplément n’est plus proposé`)
    return chosen
  })
}
