export type SalesTotals = {
  soldCount: number // completed tickets in the period
  cancelledCount: number // cancelled tickets in the period, kept out of the total
  totalCents: number // sum of completed tickets, in HTG cents
}

export type Report = SalesTotals & {
  commissionCents: number // what the seller earns
  balanceCents: number // what the seller hands back to the store
}

/**
 * Turns the period totals into the seller's report.
 * `commissionRate` is a percentage, e.g. 5 for 5 %.
 */
export function computeReport(totals: SalesTotals, commissionRate: number): Report {
  // Commission is computed once on the period total, not per ticket, so rounding errors
  // cannot add up across hundreds of sales. Half a cent rounds up (commercial rounding).
  const commissionCents = Math.round((totals.totalCents * commissionRate) / 100)
  // Balance is derived from the rounded commission, so commission + balance always equals the total.
  return { ...totals, commissionCents, balanceCents: totals.totalCents - commissionCents }
}
