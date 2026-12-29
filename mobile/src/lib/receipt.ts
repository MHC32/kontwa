import { formatAmount, formatQuantity, formatTime } from '../../../shared/money'
import type { Sale } from './checkout'
import { type ClosedDrawer, drawerSums } from './drawer'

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
/** `labels`: other words than "Servi par" and "Total", for a paper that is not a sale. */
export type Paper = ReturnType<typeof paperLines> & { labels?: { seller: string; total: string } }

/** The drawer's report: the same lines as its screen, the gap where a sale has its total. */
export function drawerPaper(d: ClosedDrawer, shop: string, address: string | null, seller: string): Paper {
  const sums = drawerSums(d, seller)
  const gap = sums.pop()!
  const at = d.closedAt ?? new Date().toISOString()
  return {
    head: [shop, address, 'Caisse fermée'].filter((t): t is string => !!t),
    when: [day.format(new Date(at)), formatTime(at)] as const,
    seller,
    labels: { seller: 'Caisse de', total: gap.label },
    items: sums.map((s, i) => ({ id: i, what: s.label, cents: s.value })),
    total: gap.value,
    paid: [],
    change: null,
    footer: '',
  }
}

/** For WhatsApp. */
export const asText = (p: Paper) =>
  [
    ...p.head,
    p.when.join(' '),
    `${p.labels?.seller ?? 'Servi par'} ${p.seller}`,
    '',
    ...p.items.map((i) => `${i.what}  ${i.cents}`),
    '',
    `${p.labels?.total ?? 'Total'}  ${p.total}`,
    ...p.paid.map(([a, b]) => `${a}  ${b}`),
    ...(p.change ? [`Rendu  ${p.change}`] : []),
    ...(p.footer ? ['', p.footer] : []),
  ].join('\n')
