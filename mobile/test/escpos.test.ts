import { columns, encode, receiptBytes, wrap } from '../src/lib/escpos'
import { paperLines } from '../src/lib/receipt'

const SALE = {
  id: 9,
  code: 'A-9',
  createdAt: '2026-12-21T19:32:00Z',
  totalCents: 195_000,
  changeCents: 5_000,
  items: [
    { lineId: 1, name: 'Riz 5 lb', quantity: 2, lineTotalCents: 150_000 },
    { lineId: 2, name: 'Café moulu de Thiotte, grand paquet', quantity: 1, lineTotalCents: 45_000 },
  ],
  payments: [{ name: 'Espèces', amountCents: 195_000, tenderedCents: 200_000 }],
}
const paper = () => paperLines(SALE, 'Boutik Solèy', 'Delmas 33', 'Nadia', 'Mèsi anpil, orevwa !')

const bytesOf = (text: string) => [...text].map((ch) => ch.charCodeAt(0))
const [ESC, FS, GS] = ['\u001b', '\u001c', '\u001d']
const COMMANDS = new RegExp(`${ESC}@|${FS}\\.|${ESC}[taEd][^]|${GS}![^]`, 'g')
/** What the paper shows: the commands taken out. */
const printed = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => String.fromCharCode(byte))
    .join('')
    .replace(COMMANDS, '')
    .split('\n')

test('French and Creole letters take one byte each, the same as in the printer’s first table', () => {
  expect(encode('éèàçêòô')).toEqual([0x82, 0x8a, 0x85, 0x87, 0x88, 0x95, 0x93])
  expect(encode('1\u00a0950,00\u202fHTG')).toEqual(bytesOf('1 950,00 HTG'))
  expect(encode('l’œuf 日')).toEqual(bytesOf("l'oeuf ?"))
})

test('no line is wider than the paper, and every amount ends at its right edge', () => {
  const lines = printed(receiptBytes(paper()))
  expect(lines.every((l) => l.length <= 32)).toBe(true)
  const rice = lines.find((l) => l.includes('Riz'))!
  expect(rice).toHaveLength(32)
  expect(rice).toMatch(/^2 . Riz 5 lb +1 500,00$/)
  expect(lines.filter((l) => l.endsWith('450,00'))).toHaveLength(1)
  expect(lines.some((l) => /^Total +1 950,00$/.test(l))).toBe(true)
  expect(lines.some((l) => /^Rendu +50,00$/.test(l))).toBe(true)
})

test('a long name folds between words, a word longer than the paper is cut', () => {
  expect(columns('Café moulu de Thiotte, grand paquet', '450,00')).toEqual(['Café moulu de Thiotte,', 'grand paquet              450,00'])
  expect(wrap('a'.repeat(40))).toEqual(['a'.repeat(32), 'a'.repeat(8)])
})

test('starts by putting the printer in a known state, the logo first', () => {
  const logo = Uint8Array.from([0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0xff])
  const bytes = [...receiptBytes(paper(), logo)]
  expect(bytes.slice(0, 7)).toEqual([0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 2])
  expect(bytes.slice(10, 19)).toEqual([...logo])
})
