import { type Raster, Receipt } from 'expo-escpos-printer'
import type { Paper } from './receipt'

// The receipt in ESC/POS, the language of thermal printers. Bytes only: no Bluetooth and no screen here, so a test reads
// exactly what the paper would. The commands themselves come from expo-escpos-printer's `Receipt`.

/** The roll in the printer: 58 mm is 384 dots and 32 letters a line, 80 mm is 576 dots and 48 letters. */
export type Width = '58mm' | '80mm'

// ponytail: one code page for every printer. One that shows other symbols in place of accents numbers its tables
// differently: give it `{ escT, table }` here, chosen by its address as the drawer is.
const CODE_PAGE = 'cp858'

/** The thousands of an amount are a no-break space on screen: a plain one on paper, where some printers draw 0xFF as a block. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

/** The same receipt as on the screen, with the shop's logo above when there is one. */
export function receiptBytes(paper: Paper, { width = '58mm', logo = null }: { width?: Width; logo?: Raster | null } = {}): Uint8Array {
  const r = new Receipt({ paper: width, codePage: CODE_PAGE })
  const pair = (left: string, right: string) => r.pair(plain(left), plain(right))

  r.align('center')
  if (logo) r.image(logo).line()
  paper.head.forEach((text, i) => {
    r.bold(i === 0).line(plain(text))
  })
  r.bold(false).align('left').rule()
  pair(...paper.when)
  pair(paper.labels?.seller ?? 'Servi par', paper.seller)
  r.rule()
  for (const item of paper.items) pair(item.what, item.cents)
  r.rule()
  // Twice as high, not as wide: the columns still line up.
  r.bold().size(1, 2)
  pair(paper.labels?.total ?? 'Total', paper.total)
  r.size(1).bold(false)
  for (const paid of paper.paid) pair(...paid)
  if (paper.change) pair('Rendu', paper.change)
  if (paper.footer) r.rule().align('center').bold().line(plain(paper.footer)).bold(false).align('left')
  // Past the tear bar. A printer with a blade cuts there, one without ignores it.
  return r.feed(4).cut().build()
}

/** Sunmi's built-in printer shows up as a paired device at this made-up address. */
export const SUNMI_INNER_PRINTER = '00:11:22:33:44:55'

/**
 * Kicks the cash drawer plugged into the printer. Most printers take ESC p: pin 2, 50 ms on, 500 ms off.
 * Sunmi's built-in printer only answers its own DLE DC4 command.
 */
export const drawerBytes = (address: string): Uint8Array =>
  address === SUNMI_INNER_PRINTER ? Uint8Array.of(0x10, 0x14, 0x00, 0x00, 0x00) : Uint8Array.of(0x1b, 0x70, 0x00, 0x19, 0xfa)

/**
 * What one Bluetooth job sends: each copy, then the drawer. One job, never a loop of them: a job that fails before its first
 * byte printed nothing and can be tried again, where a second job failing would leave the first copy on paper.
 * The drawer comes last, as on tills, so no copy's reset (ESC @) lands in the middle of its pulse.
 */
export function printJob(receipt: Uint8Array, copies: number, drawer: Uint8Array | null = null): Uint8Array {
  const parts = [...Array.from({ length: copies }, () => receipt), ...(drawer ? [drawer] : [])]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
