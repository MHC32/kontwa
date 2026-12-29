// The basket as both tills count it: the web till and the Android app. Pure code, nothing from React or the browser.
import { lineTotalCents, type RoundingRule, roundCash, taxCents } from './money'

/** An answer to a question asked about an item: "Saignant", "Fromage +50". */
export type Option = { id: number; name: string; priceCents: number }
/** How a restaurant order leaves: some taxes apply to one way only. */
export type Service = 'here' | 'takeaway' | 'delivery'
/** `value` is in hundredths of a percent (1000 = 10 %) or in cents. */
export type BasketDiscount = { id: number; name: string; kind: 'percent' | 'amount'; value: number }

export type Product = {
  id: number
  name: string
  categoryId: number | null
  barcode: string | null
  soldBy: 'unit' | 'weight'
  priceCents: number | null // null: typed at each sale
  stock: number
  trackStock: boolean
  photoId: string | null
  familyId: number | null // a version of an item sold in several sizes or colours
  familyName: string | null
  optionValues: string[] | null
  color: string | null
  description: string | null
  modifierIds: number[] // the questions to ask before it goes in the basket
  favorite?: boolean // on the first tab of the till, in this shop; missing from copies kept before it existed
  taxes: Array<{ id: number; name: string; rate: number; included: boolean; services?: Service[] }> // in this shop
}
/** The price is the item's own; its extras come on top. */
export type Line = { item: Product; quantity: number; unitPriceCents: number; options: Option[]; note?: string }

export type Method = {
  id: number
  name: string
  kind: 'cash' | 'card' | 'mobile' | 'store_card' | 'points' | 'other'
  roundingStepCents: number | null
  roundingRule: RoundingRule
  asksPhone: boolean // the provider calls the customer's phone
}

/** The same item with other extras, or another note, is another line. */
export const lineKey = ({ item, options, note = '' }: Pick<Line, 'item' | 'options' | 'note'>) =>
  `${[item.id, ...options.map((o) => o.id).sort((a, b) => a - b)].join('+')}:${note}`
export const linePrice = (line: Line) => line.unitPriceCents + line.options.reduce((sum, o) => sum + o.priceCents, 0)

/** Each line's share of the discount, cut exactly as the API cuts it, and the taxes counted on what is left: one figure per tax. */
function share(lines: Line[], gross: number, off: number, service: Service | null) {
  const found = new Map<number, { id: number; name: string; rate: number; included: boolean; cents: number }>()
  const shared: Array<Line & { grossCents: number; offCents: number }> = []
  let running = 0
  let given = 0
  for (const line of lines) {
    const full = lineTotalCents(linePrice(line), line.quantity)
    running += full
    const until = gross ? Math.floor((off * running) / gross) : 0
    const paid = full - (until - given)
    shared.push({ ...line, grossCents: full, offCents: until - given })
    given = until
    const due = line.item.taxes.filter((t) => !service || !t.services || t.services.includes(service))
    const inside = due.reduce((sum, t) => sum + (t.included ? t.rate : 0), 0)
    for (const { id, name, rate, included } of due) {
      found.set(id, { id, name, rate, included, cents: (found.get(id)?.cents ?? 0) + taxCents(paid, rate, inside) })
    }
  }
  return { shared, taxes: [...found.values()] }
}

/** The price of a basket, worked out like the API so the seller can say it before anything is sent. The API has the last word. */
export function totals({ lines, discounts, service = null }: { lines: Line[]; discounts: BasketDiscount[]; service?: Service | null }) {
  const gross = lines.reduce((sum, l) => sum + lineTotalCents(linePrice(l), l.quantity), 0)
  // Each one on the full price, then added up.
  const offs = discounts.map((d) => ({
    id: d.id,
    name: d.name,
    cents: d.kind === 'amount' ? d.value : Math.floor((gross * d.value + 5000) / 10_000),
  }))
  const off = offs.reduce((sum, d) => sum + d.cents, 0)
  const { shared, taxes } = share(lines, gross, off, service)
  const added = taxes.filter((t) => !t.included)
  return { gross, off, offs, lines: shared, taxes, added, total: gross - off + added.reduce((sum, t) => sum + t.cents, 0) }
}
/** One point pays one gourde. */
export const POINT_CENTS = 100
export const cashDue = (totalCents: number, method: Method) => roundCash(totalCents, method.roundingStepCents, method.roundingRule)

/** Notes a customer is likely to hand over: the exact amount, then the next round ones. */
export function quickCash(dueCents: number): number[] {
  const notes = [100, 250, 500, 1000, 5000].map((htg) => Math.ceil(dueCents / (htg * 100)) * htg * 100)
  return [...new Set([dueCents, ...notes])].sort((a, b) => a - b).slice(0, 4)
}

/** One more of an item, or a weight on top of the first. */
export function withItem(lines: Line[], item: Product, quantity: number, unitPriceCents: number, options: Option[] = [], note = ''): Line[] {
  const key = lineKey({ item, options, note })
  if (!lines.some((l) => lineKey(l) === key)) return [...lines, { item, quantity, unitPriceCents, options, note }]
  return lines.map((l) => (lineKey(l) === key ? { ...l, unitPriceCents, quantity: Math.round((l.quantity + quantity) * 1000) / 1000 } : l))
}

/** Changes what is said of a line. It may become the same as another one: the two are then added. */
export function withNote(lines: Line[], changed: Line, note: string): Line[] {
  const next = { ...changed, note }
  const twin = lines.find((l) => l !== changed && lineKey(l) === lineKey(next))
  if (!twin) return lines.map((l) => (l === changed ? next : l))
  return withItem(
    lines.filter((l) => l !== changed),
    next.item,
    next.quantity,
    next.unitPriceCents,
    next.options,
    note,
  )
}

/** What the API is sent for each line: it reads its own prices, except one typed at the till. */
export const saleItems = (lines: Line[]) =>
  lines.map(({ item, quantity, unitPriceCents, options, note }) => ({
    productId: item.id,
    quantity,
    ...(item.priceCents === null && { unitPriceCents }),
    ...(options.length > 0 && { optionIds: options.map((o) => o.id) }),
    ...(note && { note }),
  }))
