import { centsToText, formatHtg, initials, parseDecimal } from './format'

describe('formatHtg', () => {
  it('formats cents as gourdes', () => {
    // Intl uses narrow no-break spaces: compare on the visible characters.
    expect(formatHtg(195_000).replace(/\s/g, ' ')).toBe('1 950,00 HTG')
    expect(formatHtg(5).replace(/\s/g, ' ')).toBe('0,05 HTG')
  })
})

describe('initials', () => {
  it('keeps the first two words', () => {
    expect(initials('Patronne Démo')).toBe('PD')
    expect(initials('  jean   paul  pierre ')).toBe('JP')
  })
})

it('reads a typed amount without float errors, and refuses the rest', () => {
  expect(parseDecimal('1 950,5', 2)).toBe(195_050)
  expect(parseDecimal('0.29', 2)).toBe(29)
  expect(parseDecimal('12', 3)).toBe(12_000)
  for (const bad of ['', '-5', '1,234', 'abc', '1,2,3']) expect(parseDecimal(bad, 2)).toBeNull()
  expect([195_050, 75_000, null].map(centsToText)).toEqual(['1950,50', '750', ''])
})
