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
