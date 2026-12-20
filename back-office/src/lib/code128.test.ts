import { expect, it } from 'vitest'
import { bars, symbols } from './code128'

/** Reads the bars back the way a scanner does, knowing only the public rules: so the writer is not checked by itself. */
function widthsOf(text: string) {
  const drawn = bars(text)
  if (!drawn) return []
  const modules = Array.from({ length: drawn.width }, () => '0')
  for (const [start, width] of drawn.bars) for (let i = 0; i < width; i++) modules[start + i] = '1'
  return modules.join('').match(/.{11}/g)?.slice(0, -1) ?? []
}

it('writes the symbols of the standard', () => {
  // Worked by hand: 104 + 1×48 + 2×42 + 3×42 + 4×17 + 5×18 + 6×19 + 7×35 = 879, and 879 mod 103 = 55.
  expect(symbols('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55])
  expect(symbols('2000000000015')).toEqual([105, 20, 0, 0, 0, 0, 1, 100, 21, expect.any(Number)])
  expect(symbols('AB1234')).toEqual([104, 33, 34, 99, 12, 34, expect.any(Number)])
  expect(symbols('Épi')).toBeNull()
})

it('gives every symbol its own drawing, eleven modules wide, with an even count of dark ones', () => {
  const all = new Set<string>()
  const text = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')
  for (const s of widthsOf(text)) all.add(s)
  for (let n = 0; n < 100; n++) for (const s of widthsOf(`${String(n).padStart(2, '0')}${String(n).padStart(2, '0')}`)) all.add(s)
  expect(all.size).toBeGreaterThanOrEqual(102)
  for (const s of all) {
    expect(s).toMatch(/^1+0+1+0+1+0+$/)
    expect(s.replaceAll('0', '').length % 2).toBe(0)
  }
})
