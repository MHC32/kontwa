import { spreadDiscount } from './money.js'

/**
 * The cost of one unit after a delivery: the average of what was already there and what arrives, weighted by quantity.
 * With nothing left (or a stock below zero, sold before it was counted) the old price no longer weighs anything.
 */
export function averageCostCents(before: { quantity: number; costCents: number | null }, received: { quantity: number; totalCents: number }): number {
  const kept = before.costCents === null ? 0 : Math.max(0, before.quantity)
  return Math.round((kept * (before.costCents ?? 0) + received.totalCents) / (kept + received.quantity))
}

/** Shares the transport and the customs between the lines, by what each one is worth; by quantity when everything was free. */
export function spreadCosts(lines: Array<{ totalCents: number; quantity: number }>, costCents: number): number[] {
  const paid = lines.some((l) => l.totalCents > 0)
  return spreadDiscount(
    lines.map((l) => (paid ? l.totalCents : Math.round(l.quantity * 1000))),
    costCents,
  )
}
