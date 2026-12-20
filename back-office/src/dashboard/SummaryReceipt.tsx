import { useMe } from '../auth/session'
import { formatAmount, formatWhole } from '../lib/format'
import { imageUrl } from '../lib/image'
import { percentChange } from '../lib/period'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import type { Summary } from './summary'

const dayMonth = new Intl.DateTimeFormat('fr-HT', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const day = (iso: string) => dayMonth.format(new Date(`${iso}T00:00:00Z`))

/** The figures of the period, printed like the end of a day at the till. */
export function SummaryReceipt({ data, shop }: { data: Summary; shop: string | undefined }) {
  const { current: c, previous, payments } = data
  const store = useMe().data?.store
  const change = percentChange(c.netCents, previous.netCents)
  // Margin on the sales whose cost is known: dividing by all sales would understate it.
  const costedNet = c.netCents - c.uncostedCents
  const margin = costedNet > 0 ? Math.round((c.profitCents / costedNet) * 100) : null

  return (
    <ReceiptPrinter key={`${c.from}/${c.to}`}>
      <Receipt
        store={shop ?? store?.name ?? ''}
        logo={shop ? null : imageUrl(store?.logoId ?? null)}
        detail={c.from === c.to ? day(c.from) : `du ${day(c.from)} au ${day(c.to)}`}
      >
        <ReceiptRule />
        <p className="text-center">Ventes nettes</p>
        <p className="text-center font-display font-extrabold text-[2.6em] leading-tight">
          {formatWhole(c.netCents)} <span className="font-semibold text-base">HTG</span>
        </p>
        {change !== null && (
          <p className="text-center text-[.86em] text-paper-muted">
            {change > 0 ? '+' : ''}
            {change} % sur la période d’avant
          </p>
        )}
        <ReceiptRule />
        <dl>
          <ReceiptLine label="Ventes brutes" value={formatAmount(c.grossCents)} />
          <ReceiptLine label="Remboursements" value={formatAmount(c.refundedCents)} />
          <ReceiptLine label="Coût des articles" value={formatAmount(c.costCents)} />
          <ReceiptLine label="Bénéfice" value={formatAmount(c.profitCents)} kind="strong" />
          {margin !== null && <ReceiptLine label="Marge" value={`${margin} %`} />}
        </dl>
        {c.uncostedCents > 0 && (
          <p className="text-[.86em] text-paper-muted leading-snug">Sans compter {formatAmount(c.uncostedCents)} HTG d’articles sans prix d’achat.</p>
        )}
        <ReceiptRule />
        <dl>
          <ReceiptLine label="Ventes" value={String(c.saleCount)} />
          <ReceiptLine label="Panier moyen" value={formatAmount(c.averageSaleCents)} />
          <ReceiptLine label="Annulées" value={String(c.cancelledCount)} />
        </dl>
        {payments.length > 0 && (
          <>
            <ReceiptRule />
            <dl>
              {payments.map((p) => (
                <ReceiptLine key={p.methodId} label={p.name} value={formatAmount(p.amountCents)} />
              ))}
            </dl>
          </>
        )}
      </Receipt>
    </ReceiptPrinter>
  )
}
