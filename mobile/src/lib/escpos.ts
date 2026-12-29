import type { Paper } from './receipt'

// The receipt in ESC/POS, the language of thermal printers. Bytes only: no Bluetooth and no screen here, so a test reads
// exactly what the paper would.

/** 58 mm paper: 384 dots, 32 letters. */
export const PAPER = { dots: 384, columns: 32 }

const ESC = 0x1b
const GS = 0x1d
const START = [
  ...[ESC, 0x40], // forget whatever was set before
  ...[0x1c, 0x2e], // FS . : out of the Chinese mode these printers start in, or two accents become one ideogram
  ...[ESC, 0x74, 2], // letters of Western Europe (CP850)
]
const align = (center: boolean) => [ESC, 0x61, center ? 1 : 0]
const bold = (on: boolean) => [ESC, 0x45, on ? 1 : 0]
const double = (on: boolean) => [GS, 0x21, on ? 0x01 : 0] // twice as high, as wide: the columns still line up
const feed = (lines: number) => [ESC, 0x64, lines]

// CP850. The small letters sit where they do in CP437, the table a printer keeps when it does not know this one.
const LETTERS =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0'
const PLAIN: Record<string, string> = {
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '−': '-',
  '…': '...',
  œ: 'oe',
  Œ: 'OE',
  '€': 'EUR',
}

/** One byte a letter. What the table does not have is printed as "?", never as something else. */
export function encode(text: string): number[] {
  const plain = text
    .normalize('NFC')
    .replace(/[\s\u202f]/g, ' ')
    .replace(/[’‘“”–—−…œŒ€]/g, (ch) => PLAIN[ch] ?? ch)
  return [...plain].map((ch) => {
    const code = ch.codePointAt(0)!
    if (code >= 0x20 && code < 0x7f) return code
    const at = LETTERS.indexOf(ch)
    return at < 0 ? 0x3f : 0x80 + at
  })
}

/** Cut between words when it can, so that no line is folded by the printer itself. */
export function wrap(text: string, width = PAPER.columns): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.trim().split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line)
      line = ''
    }
    while (word.length > width) {
      lines.push(word.slice(0, width))
      word = word.slice(width)
    }
    line = line ? `${line} ${word}` : word
  }
  return [...lines, line]
}

/** A name on the left, an amount on the right. A long name takes the lines it needs; the amount stays on the last one. */
export function columns(left: string, right: string, width = PAPER.columns): string[] {
  const lines = wrap(left, width - right.length - 1)
  const last = lines.pop()!
  return [...lines, last.padEnd(width - right.length) + right]
}

/** The same receipt as on the screen, with the shop's logo above when there is one. */
export function receiptBytes(paper: Paper, logo?: Uint8Array | null): Uint8Array {
  const out: number[] = [...START]
  const line = (text: string) => out.push(...encode(text), 0x0a)
  const rows = (left: string, right: string) => {
    for (const text of columns(left, right)) line(text)
  }
  const rule = () => line('-'.repeat(PAPER.columns))

  out.push(...align(true))
  if (logo) out.push(...logo, 0x0a)
  paper.head.forEach((text, i) => {
    out.push(...bold(i === 0))
    for (const part of wrap(text)) line(part)
  })
  out.push(...bold(false), ...align(false))
  rule()
  rows(...paper.when)
  rows(paper.labels?.seller ?? 'Servi par', paper.seller)
  rule()
  for (const item of paper.items) rows(item.what, item.cents)
  rule()
  out.push(...bold(true), ...double(true))
  rows(paper.labels?.total ?? 'Total', paper.total)
  out.push(...double(false), ...bold(false))
  for (const paid of paper.paid) rows(...paid)
  if (paper.change) rows('Rendu', paper.change)
  if (paper.footer) {
    rule()
    out.push(...align(true), ...bold(true))
    for (const text of paper.footer.split('\n')) for (const part of wrap(text)) line(part)
    out.push(...bold(false), ...align(false))
  }
  out.push(...feed(4)) // past the tear bar
  return Uint8Array.from(out)
}
