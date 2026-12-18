export type RoundingRule = 'nearest' | 'up' | 'down'

/**
 * Amount to collect in cash when coins smaller than `stepCents` are not in circulation.
 * Integer arithmetic only: cents never go through a float.
 */
export function roundCash(cents: number, stepCents: number | null, rule: RoundingRule): number {
  if (!stepCents) return cents
  const remainder = cents % stepCents
  if (remainder === 0) return cents
  const down = cents - remainder
  if (rule === 'down') return down
  if (rule === 'up') return down + stepCents
  return remainder * 2 >= stepCents ? down + stepCents : down // nearest, a half goes up
}

/**
 * Price of a ticket line, rounded to the cent (half a cent goes up).
 * The quantity has at most 3 decimals (grams), so it is turned into whole thousandths first:
 * the multiplication stays exact, and the ticket total is the sum of lines already rounded.
 */
export function lineTotalCents(unitPriceCents: number, quantity: number): number {
  const thousandths = Math.round(quantity * 1000)
  return Math.floor((unitPriceCents * thousandths + 500) / 1000)
}
