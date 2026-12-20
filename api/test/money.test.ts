import { describe, expect, it } from 'vitest'
import { lineTotalCents, roundCash, taxCents } from '../src/money.js'

describe('roundCash', () => {
  // [amount due, step, rule, expected] in cents. 500 = 5 HTG.
  const cases: Array<[number, number | null, 'nearest' | 'up' | 'down', number]> = [
    [123_750, 500, 'nearest', 124_000], // 1 237,50 → 1 240 (2,50 above, 2,50 below: half goes up)
    [123_700, 500, 'nearest', 123_500], // 1 237 → 1 235
    [123_800, 500, 'nearest', 124_000], // 1 238 → 1 240
    [123_500, 500, 'nearest', 123_500], // already round: unchanged
    [123_501, 500, 'up', 124_000],
    [123_500, 500, 'up', 123_500],
    [123_999, 500, 'down', 123_500],
    [123_750, 100, 'nearest', 123_800], // step of 1 HTG
    [123_749, null, 'nearest', 123_749], // no rounding configured
    [200, 500, 'nearest', 0], // under half a step rounds to nothing
  ]
  it.each(cases)('%i, step %s, %s → %i', (cents, step, rule, expected) => {
    expect(roundCash(cents, step, rule)).toBe(expected)
  })
})

describe('lineTotalCents', () => {
  it.each([
    [12_000, 0.75, 9_000], // 0,75 kg à 120 HTG/kg = 90 HTG
    [75_000, 2, 150_000],
    [33_333, 0.5, 16_667], // 166,665 HTG : le demi-centime monte
    [10_000, 0.333, 3_330],
    [12_345, 1.001, 12_357], // 123,57345 HTG
  ])('%i cents × %f = %i cents', (unit, quantity, expected) => {
    expect(lineTotalCents(unit, quantity)).toBe(expected)
  })
})

describe('taxCents', () => {
  // [price, rate, rates already inside the price, expected]
  it.each([
    [11_000, 1000, 1000, 1_000], // 110 HTG with 10 % inside: 100 of goods, 10 of tax
    [10_000, 1000, 0, 1_000], // 10 % on top of 100
    [11_000, 500, 1000, 500], // 5 % on top, counted on the 100 of goods and not on the 110
    [12_500, 1000, 1000, 1_136], // 11,3636
    [5, 1000, 0, 1], // half a cent goes up
    [0, 1000, 1000, 0],
  ])('%i cents, rate %i, %i inside → %i', (price, rate, inside, expected) => {
    expect(taxCents(price, rate, inside)).toBe(expected)
  })
})
