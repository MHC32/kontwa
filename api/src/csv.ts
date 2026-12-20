import type { Response } from 'express'

/** One CSV cell. A leading = + - @ would run as a formula in a spreadsheet: a quote in front makes it text. */
export function cell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** 195050 → "1950,50". Already a safe cell: digits only, so a refund keeps its minus sign and still adds up. */
export const money = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')

/** Semicolons, decimal commas and a BOM: what a French spreadsheet opens correctly with a double click. */
export function sendCsv(res: Response, filename: string, header: string[], rows: string[][]): void {
  res.attachment(filename).type('text/csv')
  res.send(`\uFEFF${[header, ...rows].map((row) => row.join(';')).join('\r\n')}\r\n`)
}

/** "Téléphone " → "telephone": titles are compared without accents, capitals or spaces. */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')

/** Where each column is in the file, by its title; -1 when it is not there. */
export function columnsAt<C extends string>(header: string[] | undefined, titles: Record<C, string>): Record<C, number> {
  const found = header?.map(plain) ?? []
  return Object.fromEntries(Object.entries<string>(titles).map(([key, title]) => [key, found.indexOf(plain(title))])) as Record<C, number>
}

/** Reads a CSV file as saved by any spreadsheet: semicolons, commas or tabs, quoted cells, line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.slice(0, source.search(/[\r\n]|$/))
  const separator = [';', '\t', ','].reduce((best, s) => (firstLine.split(s).length > firstLine.split(best).length ? s : best))
  const rows: string[][] = []
  let row: string[] = []
  let cellText = ''
  let quoted = false
  for (let i = 0; i <= source.length; i++) {
    const char = source[i]
    if (quoted && char !== undefined) {
      if (char !== '"') cellText += char
      else if (source[i + 1] === '"') cellText += source[i++]
      else quoted = false
    } else if (char === '"' && cellText === '') quoted = true
    else if (char === separator || char === '\n' || char === '\r' || char === undefined) {
      row.push(cellText.trim().replace(/^'(?=[=+\-@])/, '')) // the quote `cell` puts in front of a formula
      cellText = ''
      if (char === separator) continue
      if (row.some((c) => c !== '')) rows.push(row) // an empty line, or the second half of \r\n
      row = []
    } else cellText += char
  }
  return rows
}
