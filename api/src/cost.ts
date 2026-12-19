/**
 * The cost of one unit after a delivery: the average of what was already there and what arrives, weighted by quantity.
 * With nothing left (or a stock below zero, sold before it was counted) the old price no longer weighs anything.
 */
export function averageCostCents(before: { quantity: number; costCents: number | null }, received: { quantity: number; totalCents: number }): number {
  const kept = before.costCents === null ? 0 : Math.max(0, before.quantity)
  return Math.round((kept * (before.costCents ?? 0) + received.totalCents) / (kept + received.quantity))
}
