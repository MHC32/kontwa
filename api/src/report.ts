export type SalesTotals = {
  soldCount: number // completed tickets in the period
  deletedCount: number // deleted tickets in the period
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
  // TODO(Hantz): compute commissionCents and balanceCents.
  // Rules to decide:
  // - commission is a percentage of totalCents; deleted tickets never count.
  // - amounts are integers in cents: how do you round a commission like 3 750,5 cents?
  //   (Math.round, Math.floor in favour of the store, or Math.ceil in favour of the seller?)
  // - balance = what the seller owes the store after keeping the commission.
  throw new Error('computeReport not implemented')
}
