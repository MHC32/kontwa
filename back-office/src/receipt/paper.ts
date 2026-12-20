import { formatAmount, formatDate, formatPhone, formatQuantity, formatTime } from '../lib/format'
import type { Service } from '../settings/restaurant'
import { type ReceiptLanguage, WORDS } from './words'

export type TicketTax = { name: string; rate: number; included: boolean; cents: number }
/** What a till and the back-office both know of a ticket: enough to print it. */
export type PaperTicket = {
  code: string | null // null: a bill given before paying
  createdAt: string
  totalCents: number
  roundingCents: number
  discounts: Array<{ name: string; cents: number }>
  note: string | null
  service?: Service | null // in a restaurant
  orderName?: string | null // "Table 4"
  customer: { id: number; name: string; phone?: string | null } | null
  taxes: TicketTax[]
  items: Array<{
    lineId: number
    name: string
    options: Array<{ name: string }>
    note?: string | null // "sans piment"
    quantity: number
    soldBy: 'unit' | 'weight'
    unitPriceCents: number
    lineTotalCents: number
    discountCents: number
  }>
  points?: { earned: number; balance: number } | null // none: no point moved
  payments: Array<{ name: string; amountCents: number; tenderedCents: number | null; changeCents?: number }>
}
/** What the shop wants around it. */
export type PaperTexts = {
  header: string
  footer: string
  language: ReceiptLanguage
  taxNumber: string | null
  address: string | null
  phone: string | null
}
export const NO_TEXTS: PaperTexts = { header: '', footer: '', language: 'fr', taxNumber: null, address: null, phone: null }

/** 1050 → "10,5 %". */
export const formatRate = (rate: number) => `${(rate / 100).toLocaleString('fr-HT')} %`
const taxLabel = (t: TicketTax, language: ReceiptLanguage) => `${t.name} ${formatRate(t.rate)}${t.included ? `, ${WORDS[language].inside}` : ''}`
/** Browsers do not know the months in Creole: figures read the same in both languages. */
const day = (iso: string, language: ReceiptLanguage) =>
  language === 'fr'
    ? formatDate(iso)
    : new Intl.DateTimeFormat('fr-HT', { dateStyle: 'short', timeZone: 'America/Port-au-Prince' }).format(new Date(iso))

type Line = { label: string; value: string }
export type Paper = {
  detail: string[]
  about: Line[]
  /** What this paper is, when it is not a sale. */
  kind: { title: string; detail: string } | null
  items: Array<Line & { lineId: number; notes: string[] }>
  /** Before the total: what changes it. */
  changes: Line[]
  total: Line
  after: Line[]
  header: string
  footer: string
}

type Around = { texts: PaperTexts; servedBy: string; refundOf?: string | undefined; cardLeftCents?: number | undefined; changeCents?: number }

/** The receipt, line by line, in the language of the shop. The paper, the printer and the message all say this, so they cannot disagree. */
export function readPaper(t: PaperTicket, { texts, servedBy, refundOf, cardLeftCents, changeCents }: Around): Paper {
  const w = WORDS[texts.language]
  const change = changeCents ?? t.payments.reduce((sum, p) => sum + (p.changeCents ?? 0), 0)
  const order = [t.orderName, t.service && w[t.service]].filter(Boolean).join(', ')
  return {
    detail: [
      texts.address ?? '',
      texts.phone ? `${w.phone} ${formatPhone(texts.phone)}` : '',
      texts.taxNumber ? `${w.taxNumber} ${texts.taxNumber}` : '',
    ].filter(Boolean),
    header: texts.header,
    about: [
      ...(t.code ? [{ label: w.ticket, value: t.code }] : []),
      { label: day(t.createdAt, texts.language), value: formatTime(t.createdAt) },
      { label: w.servedBy, value: servedBy },
      ...(order ? [{ label: w.order, value: order }] : []),
      ...(t.customer ? [{ label: w.customer, value: t.customer.name }] : []),
      ...(t.note ? [{ label: w.note, value: t.note }] : []),
    ],
    kind: !t.code ? { title: w.bill, detail: w.unpaid } : refundOf ? { title: w.refund, detail: `${w.ofSale} ${refundOf}` } : null,
    items: t.items.map((i) => ({
      lineId: i.lineId,
      label: i.soldBy === 'weight' ? i.name : `${formatQuantity(i.quantity)} × ${i.name}`,
      value: formatAmount(i.lineTotalCents + i.discountCents),
      notes: [
        i.options.map((o) => o.name).join(', '),
        i.note ?? '',
        i.soldBy === 'weight' ? `${formatQuantity(i.quantity)} kg × ${formatAmount(i.unitPriceCents)}` : '',
      ].filter(Boolean),
    })),
    changes: [
      ...t.discounts.map((d) => ({ label: d.name, value: formatAmount(-d.cents) })),
      ...t.taxes.filter((x) => !x.included).map((x) => ({ label: taxLabel(x, texts.language), value: formatAmount(x.cents) })),
    ],
    total: { label: !t.code ? w.due : refundOf ? w.givenBack : w.total, value: formatAmount(t.totalCents) },
    after: [
      ...t.taxes.filter((x) => x.included).map((x) => ({ label: taxLabel(x, texts.language), value: formatAmount(x.cents) })),
      ...(t.roundingCents ? [{ label: w.rounding, value: `${t.roundingCents > 0 ? '+' : '−'}${formatAmount(Math.abs(t.roundingCents))}` }] : []),
      ...t.payments.map((p) => ({ label: p.name, value: formatAmount(p.tenderedCents ?? p.amountCents) })),
      ...(change > 0 ? [{ label: w.change, value: formatAmount(change) }] : []),
      ...(cardLeftCents === undefined ? [] : [{ label: w.left, value: formatAmount(cardLeftCents) }]),
      ...(t.points?.earned ? [{ label: w.earned, value: formatQuantity(t.points.earned) }] : []),
      ...(t.points ? [{ label: w.points, value: formatQuantity(t.points.balance) }] : []),
    ],
    footer: texts.footer,
  }
}

/** The same receipt as a message: no printer needed, and the customer keeps it on their phone. */
export function paperText(store: string, paper: Paper): string {
  const say = (line: Line) => `${line.label} : ${line.value}`
  const blocks = [
    [`*${store}*`, ...paper.detail, paper.header],
    paper.about.map(say),
    paper.kind ? [paper.kind.title, paper.kind.detail] : [],
    paper.items.flatMap((i) => [say(i), ...i.notes.map((n) => `  ${n}`)]),
    [...paper.changes.map(say), `*${paper.total.label} : ${paper.total.value} HTG*`, ...paper.after.map(say)],
    [paper.footer],
  ]
  return blocks
    .map((lines) => lines.filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n')
}

/** Opens WhatsApp with the text ready. Without a number, the person picks the contact; nothing is sent until they press send. */
export const whatsappUrl = (phone: string | null | undefined, text: string) =>
  `https://wa.me/${phone?.replace(/\D/g, '') ?? ''}?text=${encodeURIComponent(text)}`
