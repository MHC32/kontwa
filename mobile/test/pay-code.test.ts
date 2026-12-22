import { payCode, shortCode, windowAt } from '../src/lib/pay-code'

// Signed by Node's own crypto, as the API does; api/test/customer-phones.test.ts and the web space check the same values.
const EXPECTED: Array<[number, string]> = [
  [0, 'KW1.42.1.p_YWePLKpk76PIJZfKM3d1'],
  [1, 'KW1.42.1.fJcYFe3oOxIEHiBrBkRK7m'],
  [59000000, 'KW1.42.1.T27Fp3CB54GYKuggArBfHH'],
]

test('signs like the API, without asking it anything', () => {
  const phone = { phoneId: 42, secret: 'a-secret-only-for-this-test' }
  for (const [window, code] of EXPECTED) expect(payCode(phone, window, true)).toBe(code)
  expect(payCode(phone, 0, false)).not.toContain(EXPECTED[0]![1].slice(-22))
  expect(shortCode(EXPECTED[0]![1])).toMatch(/^\d{3} · \d{3}$/)
  expect(windowAt(29_999)).toBe(0)
  expect(windowAt(30_000)).toBe(1)
})
