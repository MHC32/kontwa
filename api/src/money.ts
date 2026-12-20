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

/** `value` is in hundredths of a percent (1000 = 10 %) or in cents. Half a cent goes up. */
export function discountCents(totalCents: number, discount: { kind: 'percent' | 'amount'; value: number }): number {
  if (discount.kind === 'amount') return discount.value
  return Number((BigInt(totalCents) * BigInt(discount.value) + 5000n) / 10_000n)
}

/**
 * Shares a discount between the lines, by what each one weighs in the total. Each share is the difference between two
 * running totals, so they add up to the discount to the cent, and none is larger than its line.
 */
export function spreadDiscount(lineCents: number[], discount: number): number[] {
  const total = BigInt(lineCents.reduce((sum, cents) => sum + cents, 0))
  if (total === 0n || discount === 0) return lineCents.map(() => 0)
  let running = 0n
  let given = 0n
  return lineCents.map((cents) => {
    running += BigInt(cents)
    const until = (BigInt(discount) * running) / total
    const share = until - given
    given = until
    return Number(share)
  })
}

/**
 * The part of a price that is a tax. `includedRates` adds up the taxes already inside that price, in hundredths of a
 * percent: 110 HTG with 10 % inside is 100 HTG of goods, and every tax, inside or on top, is counted on those 100.
 */
export function taxCents(priceCents: number, rate: number, includedRates: number): number {
  const goods = BigInt(10_000 + includedRates)
  return Number((BigInt(priceCents) * BigInt(rate) * 2n + goods) / (goods * 2n))
}

/**
 * What one line gives back for `quantity` more, discount included. Counted from everything returned so far:
 * three refunds of one third add up to exactly what was paid.
 */
export function refundLineCents(
  line: { paidCents: number; quantity: number; refundedQuantity: number; refundedCents: number },
  quantity: number,
): number {
  const sold = BigInt(Math.round(line.quantity * 1000))
  const back = BigInt(Math.round((line.refundedQuantity + quantity) * 1000))
  const due = Number((BigInt(line.paidCents) * back * 2n + sold) / (sold * 2n))
  return Math.max(0, due - line.refundedCents)
}
