import { formatAmount, formatDate, formatHtg, formatQuantity, formatTime } from '../lib/format'
import { imageUrl } from '../lib/image'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { withOptions } from '../tickets/tickets'
import { Button } from '../ui/Button'
import { Sheet } from '../ui/Sheet'
import type { Seller, TillStore } from './device'
import type { Sale } from './till'

/** The change to give comes first: the seller has the drawer open and the customer is waiting. */
export function SaleDone({ sale, store, seller, onClose }: { sale: Sale; store: TillStore; seller: Seller; onClose: () => void }) {
  const left = sale.payments.find((p) => p.card)?.card?.balanceCents
  return (
    <Sheet title={sale.changeCents > 0 ? `À rendre : ${formatHtg(sale.changeCents)}` : 'Vente enregistrée'} wall onClose={onClose}>
      <div className="flex flex-1 flex-col gap-4 px-5 pb-6">
        {sale.cardEarned && (
          <p className="rounded-[14px] bg-accent px-5 py-4 text-on-accent">
            <strong className="block font-display text-xl">{sale.customer?.name} a gagné une carte !</strong>
            Dites-le-lui : un responsable peut la préparer.
          </p>
        )}
        <ReceiptPrinter>
          <Receipt store={store.name} logo={imageUrl(store.logoId)} detail="">
            <ReceiptRule />
            <dl>
              <ReceiptLine label="Ticket" value={sale.code} kind="small" />
              <ReceiptLine label={formatDate(sale.createdAt)} value={formatTime(sale.createdAt)} kind="small" />
              <ReceiptLine label="Servi par" value={seller.fullName} kind="small" />
              {sale.customer && <ReceiptLine label="Client" value={sale.customer.name} kind="small" />}
            </dl>
            <ReceiptRule />
            <dl>
              {sale.items.map((i) => (
                <ReceiptLine
                  key={i.lineId}
                  label={`${formatQuantity(i.quantity)} × ${withOptions(i)}`}
                  value={formatAmount(i.lineTotalCents + i.discountCents)}
                />
              ))}
            </dl>
            <ReceiptRule />
            <dl>
              {sale.discount && <ReceiptLine label={sale.discount.name} value={formatAmount(-sale.discount.cents)} />}
              <ReceiptLine label="Total" value={formatAmount(sale.totalCents)} kind="due" />
              {sale.roundingCents !== 0 && <ReceiptLine label="Arrondi" value={formatAmount(sale.roundingCents)} />}
              {sale.payments.map((p) => (
                <ReceiptLine key={p.name} label={p.name} value={formatAmount(p.tenderedCents ?? p.amountCents)} />
              ))}
              {sale.changeCents > 0 && <ReceiptLine label="Monnaie rendue" value={formatAmount(sale.changeCents)} />}
              {left !== undefined && <ReceiptLine label="Reste sur la carte" value={formatAmount(left)} />}
            </dl>
          </Receipt>
        </ReceiptPrinter>
        <Button variant="main" onClick={onClose} className="mt-auto py-4! text-lg">
          Vente suivante
        </Button>
      </div>
    </Sheet>
  )
}
