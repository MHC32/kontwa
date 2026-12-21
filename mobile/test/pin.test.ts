import { type Key, press } from '../src/lib/pin'

test('digits stop at four, and a fifth tap changes nothing', () => {
  expect((['1', '2', '3', '4', '5'] as Key[]).reduce(press, '')).toBe('1234')
})

test('erase takes back the last digit, and does nothing on an empty PIN', () => {
  expect(press('12', 'erase')).toBe('1')
  expect(press('', 'erase')).toBe('')
})
