const htg = new Intl.NumberFormat('fr-HT', { style: 'currency', currency: 'HTG', currencyDisplay: 'code' })

/** 195000 cents → "1 950,00 HTG". Cents stay integers until this last step. */
// Intl separates thousands with a narrow no-break space, nearly invisible in some fonts: use a regular one. And a real minus sign.
const wide = (text: string) => text.replace(/\u202f/g, '\u00a0').replace('-', '−')
export const formatHtg = (cents: number) => wide(htg.format(cents / 100))

const amount = new Intl.NumberFormat('fr-HT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat('fr-HT', { maximumFractionDigits: 0 })
/** For a column of amounts, where the currency is already said: "1 950,00". */
export const formatAmount = (cents: number) => wide(amount.format(cents / 100))
/** For a glance at a big figure: "142 200". Never for an amount to pay. */
export const formatWhole = (cents: number) => wide(whole.format(cents / 100))

/** "1 article", "2 articles". */
export const plural = (count: number, word: string) => `${wide(whole.format(count))} ${word}${count > 1 ? 's' : ''}`

/** "+50937001234" → "+509 3700 1234". Foreign numbers stay as they are. */
export const formatPhone = (phone: string) => phone.replace(/^(\+509)(\d{4})(\d{4})$/, '$1\u00a0$2\u00a0$3')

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

const longDay = new Intl.DateTimeFormat('fr-HT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
/** A calendar day, already in Haiti: "2026-12-17" → "Jeudi 17 décembre". */
export const formatDay = (day: string) => {
  const text = longDay.format(new Date(`${day}T00:00:00Z`))
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const date = new Intl.DateTimeFormat('fr-HT', { dateStyle: 'long', timeZone: 'America/Port-au-Prince' })
export const formatDate = (iso: string) => date.format(new Date(iso))

const time = new Intl.DateTimeFormat('fr-HT', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Port-au-Prince' })
export const formatTime = (iso: string) => time.format(new Date(iso))

export const formatQuantity = (quantity: number) => wide(quantity.toLocaleString('fr-HT', { maximumFractionDigits: 3 }))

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

/** The tax inside or on top of a price, like the API: every tax is counted on the price without the ones already inside it. */
export const taxCents = (priceCents: number, rate: number, includedRates: number) =>
  Math.floor((2 * priceCents * rate + 10_000 + includedRates) / (2 * (10_000 + includedRates)))

/** What a customer gets back for `quantity` more of a line, its discount included: the API's own sum, shown before confirming. */
export function refundLineCents(
  line: { lineTotalCents: number; quantity: number; refundable: number; refundedCents: number },
  quantity: number,
): number {
  const sold = Math.round(line.quantity * 1000)
  const back = Math.round((line.quantity - line.refundable + quantity) * 1000)
  return quantity > 0 ? Math.max(0, Math.round((line.lineTotalCents * back) / sold) - line.refundedCents) : 0
}

/** The same, with the taxes paid on top: each one is given back by its own cumulative sum, as it was paid. */
export const refundWithTaxes = (line: Parameters<typeof refundLineCents>[0] & { addedTaxes: number[] }, quantity: number): number =>
  line.addedTaxes.reduce(
    (sum, cents) => {
      const tax = { lineTotalCents: cents, quantity: line.quantity, refundable: line.quantity, refundedCents: 0 }
      const before = refundLineCents(tax, line.quantity - line.refundable)
      return sum + refundLineCents({ ...tax, refundable: line.refundable, refundedCents: before }, quantity)
    },
    refundLineCents(line, quantity),
  )

/** 200 → "3 h 20". */
export const formatMinutes = (minutes: number) => `${wide(whole.format(Math.floor(minutes / 60)))} h ${String(minutes % 60).padStart(2, '0')}`
