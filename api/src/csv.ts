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
