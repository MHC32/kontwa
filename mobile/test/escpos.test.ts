import { drawerBytes, printJob, receiptBytes, SUNMI_INNER_PRINTER } from '../src/lib/escpos'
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
const paper = (footer = 'Mèsi anpil, orevwa !') => paperLines(SALE, 'Boutik Solèy', 'Delmas 33', 'Nadia', footer)

const [ESC, FS, GS] = ['\u001b', '\u001c', '\u001d']
const COMMANDS = new RegExp(`${ESC}@|${FS}\\.|${ESC}[taEd][^]|${GS}![^]|${GS}V[^][^]`, 'g')
const asText = (bytes: ArrayLike<number>) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
/** What the paper shows: the commands taken out. */
const printed = (bytes: Uint8Array) => asText(bytes).replace(COMMANDS, '').split('\n')

test('starts by putting the printer in a known state, on the Western European table with the euro (CP858)', () => {
  expect([...receiptBytes(paper()).slice(0, 7)]).toEqual([0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 19])
})

test('French and Creole letters take one byte each, from CP858', () => {
  const bytes = receiptBytes(paper('éèàçêòô É € l’œuf'))
  const expected = [0x82, 0x8a, 0x85, 0x87, 0x88, 0x95, 0x93, 0x20, 0x90, 0x20, 0xd5, 0x20, ...[..."l'oeuf"].map((ch) => ch.charCodeAt(0))]
  expect(asText(bytes)).toContain(asText(expected))
})

test('on 58 mm paper no line is wider than 32 letters, and every amount ends at its right edge', () => {
  const lines = printed(receiptBytes(paper(), { width: '58mm' }))
  expect(lines.every((l) => l.length <= 32)).toBe(true)
  const rice = lines.find((l) => l.includes('Riz'))!
  expect(rice).toHaveLength(32)
  expect(rice).toMatch(/^2 . Riz 5 lb +1 500,00$/)
  // The long name folds between words; its amount stays on its last line.
  expect(lines.some((l) => /^1 . Caf. moulu de$/.test(l))).toBe(true)
  expect(lines.filter((l) => l.endsWith('450,00'))).toEqual(['Thiotte, grand paquet     450,00'])
  expect(lines.some((l) => /^Total +1 950,00$/.test(l))).toBe(true)
  expect(lines.some((l) => /^Rendu +50,00$/.test(l))).toBe(true)
  expect(lines).toContain('-'.repeat(32))
})

test('on 80 mm paper the same receipt takes 48 letters a line, and the long name no longer folds', () => {
  const lines = printed(receiptBytes(paper(), { width: '80mm' }))
  expect(lines.every((l) => l.length <= 48)).toBe(true)
  expect(lines.find((l) => l.includes('Riz'))).toHaveLength(48)
  expect(lines.find((l) => l.includes('Caf'))).toMatch(/^1 . Caf. moulu de Thiotte, grand paquet +450,00$/)
  expect(lines.find((l) => l.includes('Caf'))).toHaveLength(48)
  expect(lines).toContain('-'.repeat(48))
})

test('the thousands of an amount are a plain space on paper', () => {
  const total = printed(receiptBytes(paper())).find((l) => l.startsWith('Total'))!
  expect(total).toMatch(/1 950,00$/)
  expect([...total].every((ch) => ch.charCodeAt(0) < 0x80)).toBe(true)
})

test('the logo comes first, centred', () => {
  const logo = { width: 8, height: 1, data: Uint8Array.of(0xff) }
  const bytes = [...receiptBytes(paper(), { logo })]
  // reset and table (7 bytes), centre (3), then GS v 0 of 1 byte by 1 row
  expect(bytes.slice(7, 19)).toEqual([0x1b, 0x61, 1, 0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0xff])
})

test('the drawer is kicked with ESC p, or with DLE DC4 on Sunmi’s built-in printer', () => {
  expect([...drawerBytes('00:00:00:00:00:01')]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa])
  expect([...drawerBytes(SUNMI_INNER_PRINTER)]).toEqual([0x10, 0x14, 0x00, 0x00, 0x00])
})

test('one job holds every copy, then the drawer once', () => {
  const receipt = Uint8Array.of(1, 2, 3)
  const drawer = Uint8Array.of(9)
  expect([...printJob(receipt, 1)]).toEqual([1, 2, 3])
  expect([...printJob(receipt, 3, drawer)]).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 9])
  expect([...printJob(new Uint8Array(), 0, drawer)]).toEqual([9])
})
