import { formatHtg, initials } from './format'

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
