import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useMe } from '../auth/session'
import { formatDateTime, formatWhole } from '../lib/format'
import { imageUrl } from '../lib/image'
import { GiveReceipt, PaperReceipt } from '../receipt/PaperReceipt'
import { NO_TEXTS, readPaper } from '../receipt/paper'
import { ReceiptPrinter } from '../receipt/Receipt'
import { useReceipt } from '../settings/settings'
import { Button, buttonClass } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { CancelDialog, RefundDialog } from './dialogs'
import { type Ticket, typeOf, useTicket } from './tickets'

/** A ticket as the customer got it, and what can still be done with it. */
export function TicketReceipt({ id, onRefunded }: { id: string; onRefunded: (refundId: number) => void }) {
  const ticket = useTicket(id)
  if (ticket.isPending) return <Loading className="px-4 pt-12 text-center">Impression du reçu…</Loading>
  if (ticket.isError) return <Alert className="mx-4 mt-12">{ticket.error.message}</Alert>
  return (
    <>
      <Paper key={`paper-${id}`} ticket={ticket.data} />
      <Actions key={`actions-${id}`} ticket={ticket.data} onRefunded={onRefunded} />
    </>
  )
}

function Paper({ ticket: t }: { ticket: Ticket }) {
  const store = useMe().data?.store
  const texts = useReceipt().data ?? NO_TEXTS
  const paper = readPaper(t, { texts, servedBy: t.employeeName, refundOf: t.refundOf?.code })
  const shown = { store: store?.name ?? '', logo: imageUrl(store?.logoId ?? null), paper }
  return (
    <>
      <ReceiptPrinter>
        <PaperReceipt {...shown}>
          {typeOf(t) === 'cancelled' && (
            <span className="absolute top-[42%] left-1/2 -translate-x-1/2 -rotate-12 rounded-[10px] border-4 border-[#bf4545] bg-white/85 px-[.6em] font-display font-extrabold text-[#bf4545] text-[2rem]">
              Annulé
            </span>
          )}
        </PaperReceipt>
      </ReceiptPrinter>
      {t.status === 'completed' && (
        <div className="mb-3 px-4">
          <GiveReceipt {...shown} phone={t.customer?.phone} />
        </div>
      )}
    </>
  )
}

const note = 'rounded-[10px] px-4 py-3 font-semibold'

function Actions({ ticket: t, onRefunded }: { ticket: Ticket; onRefunded: (refundId: number) => void }) {
  const [dialog, setDialog] = useState<'cancel' | 'refund' | null>(null)
  const { search } = useLocation()
  const close = () => setDialog(null)
  // The same rules as the API, so a button that would be refused is not offered.
  const canCancel = typeOf(t) === 'sale' && t.refunds.length === 0
  const canRefund = t.items.some((item) => item.refundable > 0)

  return (
    <div className="flex flex-col gap-3 px-4">
      {t.status === 'cancelled' && t.cancelledAt && (
        <p className={`${note} bg-danger-soft text-danger`}>
          Vente annulée le {formatDateTime(t.cancelledAt)} par {t.cancelledByName}. Motif : {t.cancelReason}
        </p>
      )}
      {t.refundOf && (
        <Link to={{ pathname: `/tickets/${t.refundOf.id}`, search }} replace className={buttonClass('line')}>
          Voir la vente d’origine
        </Link>
      )}
      {t.refunds.length > 0 && (
        <div className={`${note} bg-warning-soft text-warning`}>
          <p>{formatWhole(t.refunds.reduce((sum, r) => sum + r.totalCents, 0))} HTG déjà remboursés.</p>
          {t.refunds.map((r) => (
            <Link key={r.id} to={{ pathname: `/tickets/${r.id}`, search }} replace className="block underline underline-offset-3">
              Voir {r.code}
            </Link>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-3 *:flex-1">
        {canRefund && (
          <Button onClick={() => setDialog('refund')} variant="main">
            Rembourser
          </Button>
        )}
        {canCancel && (
          <Button onClick={() => setDialog('cancel')} variant="danger-line">
            Annuler la vente
          </Button>
        )}
      </div>
      {dialog === 'cancel' && <CancelDialog ticket={t} onClose={close} />}
      {dialog === 'refund' && <RefundDialog ticket={t} onClose={close} onRefunded={onRefunded} />}
    </div>
  )
}
