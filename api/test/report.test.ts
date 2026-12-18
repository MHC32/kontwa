import { describe, expect, it } from 'vitest'
import { computeReport } from '../src/report.js'

const totals = (totalCents: number) => ({ soldCount: 3, cancelledCount: 1, totalCents })

describe('computeReport', () => {
  it('applies the percentage to the total', () => {
    expect(computeReport(totals(150_000), 5)).toMatchObject({ commissionCents: 7_500, balanceCents: 142_500 })
  })

  it('rounds half a cent up', () => {
    // 5 % of 75 010 = 3 750.5
    expect(computeReport(totals(75_010), 5).commissionCents).toBe(3_751)
  })

  it('handles decimal rates such as 2.5 %', () => {
    expect(computeReport(totals(100_000), 2.5).commissionCents).toBe(2_500)
  })

  it('keeps commission + balance equal to the total', () => {
    for (const total of [1, 99, 75_010, 123_457, 9_999_999]) {
      const { commissionCents, balanceCents } = computeReport(totals(total), 7.25)
      expect(commissionCents + balanceCents).toBe(total)
    }
  })

  it('returns zeros for a period without sales', () => {
    expect(computeReport(totals(0), 5)).toMatchObject({ commissionCents: 0, balanceCents: 0 })
  })
})
