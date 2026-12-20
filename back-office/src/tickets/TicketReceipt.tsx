import { useState } from 'react'
import { useRight } from '../auth/rights'
import { useMe } from '../auth/session'
import { formatDateTime, formatWhole } from '../lib/format'
import { imageUrl } from '../lib/image'
import { GiveReceipt, PaperReceipt } from '../receipt/PaperReceipt'
import { NO_TEXTS, readPaper } from '../receipt/paper'
import { ReceiptPrinter } from '../receipt/Receipt'
import { useReceipt } from '../settings/settings'
import { Button, linkClass } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { CancelDialog, RefundDialog } from './dialogs'
import { type Ticket, typeOf, useTicket } from './tickets'

/** A ticket as the customer got it, and what can still be done with it. */
export function TicketReceipt({ id, onOpen }: { id: string; onOpen: (ticketId: number) => void }) {
  const ticket = useTicket(id)
  if (ticket.isPending) return <Loading className="px-4 pt-12 text-center">Impression du reçu…</Loading>
  if (ticket.isError) return <Alert className="mx-4 mt-12">{ticket.error.message}</Alert>
  return (
    <>
      <Paper key={`paper-${id}`} ticket={ticket.data} />
      <Actions key={`actions-${id}`} ticket={ticket.data} onOpen={onOpen} />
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

function Actions({ ticket: t, onOpen }: { ticket: Ticket; onOpen: (ticketId: number) => void }) {
  const [dialog, setDialog] = useState<'cancel' | 'refund' | null>(null)
  const sale = t.refundOf
  const close = () => setDialog(null)
  // The same rules as the API, so a button that would be refused is not offered.
  const canCancel = useRight('cancel').offered && typeOf(t) === 'sale' && t.refunds.length === 0
  const canRefund = useRight('refund').offered && t.items.some((item) => item.refundable > 0)

  return (
    <div className="flex flex-col gap-3 px-4">
      {t.status === 'cancelled' && t.cancelledAt && (
        <p className={`${note} bg-danger-soft text-danger`}>
          Vente annulée le {formatDateTime(t.cancelledAt)} par {t.cancelledByName}
          {t.cancelApprovedByName && `, avec l’accord de ${t.cancelApprovedByName}`}. Motif : {t.cancelReason}
        </p>
      )}
      {t.recordedAt && <p className={`${note} bg-border`}>Vendu sans connexion, reçu le {formatDateTime(t.recordedAt)}.</p>}
      {t.approvedByName && (
        <p className={`${note} bg-border`}>
          {t.kind === 'refund' ? 'Remboursement autorisé' : 'Remise autorisée'} par {t.approvedByName}.
        </p>
      )}
      {sale && <Button onClick={() => onOpen(sale.id)}>Voir la vente d’origine</Button>}
      {t.refunds.length > 0 && (
        <div className={`${note} bg-warning-soft text-warning`}>
          <p>{formatWhole(t.refunds.reduce((sum, r) => sum + r.totalCents, 0))} HTG déjà remboursés.</p>
          {t.refunds.map((r) => (
            <button key={r.id} type="button" onClick={() => onOpen(r.id)} className={`block ${linkClass} text-inherit!`}>
              Voir {r.code}
            </button>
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
      {dialog === 'refund' && <RefundDialog ticket={t} onClose={close} onRefunded={onOpen} />}
    </div>
  )
}
