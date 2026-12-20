import { Fragment, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useMe } from '../auth/session'
import { formatAmount, formatDate, formatDateTime, formatQuantity, formatTime, formatWhole } from '../lib/format'
import { imageUrl } from '../lib/image'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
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
      <ReceiptPrinter key={`paper-${id}`}>
        <Paper ticket={ticket.data} />
      </ReceiptPrinter>
      <Actions key={`actions-${id}`} ticket={ticket.data} onRefunded={onRefunded} />
    </>
  )
}

function Paper({ ticket: t }: { ticket: Ticket }) {
  const store = useMe().data?.store
  const footer = useReceipt().data?.footer
  const type = typeOf(t)
  return (
    <Receipt store={store?.name ?? ''} logo={imageUrl(store?.logoId ?? null)} detail={store?.address ?? ''}>
      <ReceiptRule />
      <dl>
        <ReceiptLine label="Ticket" value={t.code} kind="small" />
        <ReceiptLine label={formatDate(t.createdAt)} value={formatTime(t.createdAt)} kind="small" />
        <ReceiptLine label="Servi par" value={t.employeeName} kind="small" />
        {t.customer && <ReceiptLine label="Client" value={t.customer.name} kind="small" />}
      </dl>
      <ReceiptRule />
      {t.refundOf && (
        <>
          <p className="text-center font-bold">Remboursement</p>
          <p className="text-center text-[.84em] text-paper-muted">de la vente {t.refundOf.code}</p>
          <ReceiptRule />
        </>
      )}
      {t.items.map((item) => {
        const quantity = formatQuantity(item.quantity)
        const weight = item.soldBy === 'weight'
        return (
          <div key={item.lineId}>
            <p className="flex justify-between gap-4">
              <span className="min-w-0">{weight ? item.name : `${quantity} × ${item.name}`}</span>
              <span>{formatAmount(item.lineTotalCents + (t.discount ? item.discountCents : 0))}</span>
            </p>
            {item.options.length > 0 && <p className="text-[.84em] text-paper-muted">{item.options.map((o) => o.name).join(', ')}</p>}
            {weight && (
              <p className="text-[.84em] text-paper-muted">
                {quantity} kg × {formatAmount(item.unitPriceCents)}
              </p>
            )}
          </div>
        )
      })}
      <ReceiptRule />
      <dl>
        {t.discount && <ReceiptLine label={t.discount.name} value={formatAmount(-t.discount.cents)} />}
        <ReceiptLine label={t.kind === 'refund' ? 'Rendu' : 'Total'} value={formatAmount(t.totalCents)} kind="due" />
        {t.roundingCents !== 0 && (
          <ReceiptLine label="Arrondi" value={`${t.roundingCents > 0 ? '+' : '−'}${formatAmount(Math.abs(t.roundingCents))}`} />
        )}
        {t.payments.map((p) => (
          <Fragment key={p.id}>
            <ReceiptLine label={p.name} value={formatAmount(p.tenderedCents ?? p.amountCents)} />
            {p.changeCents > 0 && <ReceiptLine label="Monnaie rendue" value={formatAmount(p.changeCents)} />}
          </Fragment>
        ))}
      </dl>
      {footer && (
        <>
          <ReceiptRule />
          <p className="whitespace-pre-line break-words text-center">{footer}</p>
        </>
      )}
      {type === 'cancelled' && (
        <span className="absolute top-[42%] left-1/2 -translate-x-1/2 -rotate-12 rounded-[10px] border-4 border-[#bf4545] bg-white/85 px-[.6em] font-display font-extrabold text-[#bf4545] text-[2rem]">
          Annulé
        </span>
      )}
    </Receipt>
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
