const htg = new Intl.NumberFormat('fr-HT', { style: 'currency', currency: 'HTG', currencyDisplay: 'code' })

/** 195000 cents → "1 950,00 HTG". Cents stay integers until this last step. */
// Intl separates thousands with a narrow no-break space, nearly invisible in Plus Jakarta Sans: use a regular one.
export const formatHtg = (cents: number) => htg.format(cents / 100).replace(/\u202f/g, '\u00a0')

/** Initials for an avatar: "Patronne Démo" → "PD". */
export const initials = (fullName: string) =>
  fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('')

const dateTime = new Intl.DateTimeFormat('fr-HT', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Port-au-Prince' })

/** Date and time in Haiti, whatever the time zone of the computer. */
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))

export const formatQuantity = (quantity: number) => quantity.toLocaleString('fr-HT', { maximumFractionDigits: 3 })

/** Same rounding as the API (whole thousandths, half a cent up), to show an amount before it is confirmed. */
export const lineTotalCents = (unitPriceCents: number, quantity: number) => Math.floor((unitPriceCents * Math.round(quantity * 1000) + 500) / 1000)

export type RoundingRule = 'nearest' | 'up' | 'down'

/** Same rule as the API, to show an example: what a customer pays when small coins are not in circulation. */
export function roundCash(cents: number, stepCents: number | null, rule: RoundingRule): number {
  const remainder = stepCents ? cents % stepCents : 0
  if (!stepCents || remainder === 0) return cents
  const up = rule === 'up' || (rule === 'nearest' && remainder * 2 >= stepCents)
  return cents - remainder + (up ? stepCents : 0)
}

/** Typed text → whole units of the last decimal: "1 950,5" with 2 decimals → 195050. Never goes through a float. */
export function parseDecimal(text: string, decimals: number): number | null {
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(text.replace(/\s/g, ''))
  if (!match || (match[2]?.length ?? 0) > decimals) return null
  return Number(match[1] + (match[2] ?? '').padEnd(decimals, '0'))
}

/** The opposite, to fill a form: 195050 → "1950,50", 75000 → "750". */
export const centsToText = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(cents % 100 ? 2 : 0).replace('.', ','))
