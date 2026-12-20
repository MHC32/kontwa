import { formatHtg } from '../lib/format'
import { imageUrl } from '../lib/image'
import { GiveReceipt, PaperReceipt } from '../receipt/PaperReceipt'
import { NO_TEXTS, readPaper } from '../receipt/paper'
import { ReceiptPrinter } from '../receipt/Receipt'
import { useReceipt } from '../settings/settings'
import { Button } from '../ui/Button'
import { Sheet } from '../ui/Sheet'
import type { Seller, TillStore } from './device'
import type { Sale } from './till'

/** The change to give comes first: the seller has the drawer open and the customer is waiting. */
export function SaleDone({ sale, store, seller, onClose }: { sale: Sale; store: TillStore; seller: Seller; onClose: () => void }) {
  const paper = readPaper(sale, {
    texts: useReceipt().data ?? NO_TEXTS, // a receipt without its footer beats no receipt
    servedBy: seller.fullName,
    cardLeftCents: sale.payments.find((p) => p.card)?.card?.balanceCents,
    changeCents: sale.changeCents,
  })
  const shown = { store: store.name, logo: imageUrl(store.logoId), paper }
  return (
    <Sheet title={sale.changeCents > 0 ? `À rendre : ${formatHtg(sale.changeCents)}` : 'Vente enregistrée'} wall onClose={onClose}>
      <div className="flex flex-1 flex-col gap-4 px-5 pb-6">
        {sale.waiting && (
          <p className="rounded-[14px] bg-warning-soft px-5 py-4 text-warning">
            <strong className="block">Sans connexion</strong>
            La vente est gardée sur cet appareil. Elle partira toute seule quand le réseau reviendra.
          </p>
        )}
        {sale.cardEarned && (
          <p className="rounded-[14px] bg-accent px-5 py-4 text-on-accent">
            <strong className="block font-display text-xl">{sale.customer?.name} a gagné une carte !</strong>
            Dites-le-lui : un responsable peut la préparer.
          </p>
        )}
        <ReceiptPrinter>
          <PaperReceipt {...shown} />
        </ReceiptPrinter>
        <GiveReceipt {...shown} phone={sale.customer?.phone} />
        <Button variant="main" onClick={onClose} className="mt-auto py-4! text-lg">
          Vente suivante
        </Button>
      </div>
    </Sheet>
  )
}
