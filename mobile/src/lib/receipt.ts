import { formatAmount, formatQuantity, formatTime } from '../../../shared/money'
import type { Sale } from './checkout'

const day = new Intl.DateTimeFormat('fr-HT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Port-au-Prince' })

/** The receipt as lines of two columns: the same text goes on screen, on paper and into WhatsApp. */
export function paperLines(sale: Sale, shop: string, address: string | null, seller: string, footer: string) {
  return {
    head: [shop, address].filter((t): t is string => !!t),
    when: [day.format(new Date(sale.createdAt)), formatTime(sale.createdAt)] as const,
    seller,
    items: sale.items.map((i) => ({ id: i.lineId, what: `${formatQuantity(i.quantity)} × ${i.name}`, cents: formatAmount(i.lineTotalCents) })),
    total: formatAmount(sale.totalCents),
    paid: sale.payments.map((p) => [p.name, formatAmount(p.tenderedCents ?? p.amountCents)] as const),
    change: sale.changeCents > 0 ? formatAmount(sale.changeCents) : null,
    footer,
  }
}
export type Paper = ReturnType<typeof paperLines>

/** For WhatsApp. */
export const asText = (p: Paper) =>
  [
    ...p.head,
    p.when.join(' '),
    `Servi par ${p.seller}`,
    '',
    ...p.items.map((i) => `${i.what}  ${i.cents}`),
    '',
    `Total  ${p.total}`,
    ...p.paid.map(([a, b]) => `${a}  ${b}`),
    ...(p.change ? [`Rendu  ${p.change}`] : []),
    ...(p.footer ? ['', p.footer] : []),
  ].join('\n')
