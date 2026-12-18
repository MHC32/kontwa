import { haitiDay, percentChange, periodRange } from './period'

describe('periodRange', () => {
  it('counts today in the period', () => {
    expect(periodRange('today', '2026-12-18')).toEqual({ from: '2026-12-18', to: '2026-12-18' })
    expect(periodRange('7d', '2026-12-18')).toEqual({ from: '2026-12-12', to: '2026-12-18' })
    expect(periodRange('30d', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' })
  })
})

describe('haitiDay', () => {
  it('uses the day in Haiti, not on the computer', () => {
    // 2 a.m. UTC on the 19th is still 9 p.m. on the 18th in Port-au-Prince.
    expect(haitiDay(new Date('2026-12-19T02:00:00Z'))).toBe('2026-12-18')
  })
})

describe('percentChange', () => {
  it('rounds to a whole percent, and has nothing to say without a previous figure', () => {
    expect(percentChange(110, 100)).toBe(10)
    expect(percentChange(90, 100)).toBe(-10)
    expect(percentChange(50, 0)).toBeNull()
  })
})
