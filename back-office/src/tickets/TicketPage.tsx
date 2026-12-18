import { ArrowLeft } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { formatDateTime, formatHtg, formatQuantity } from '../lib/format'
import { CancelDialog, RefundDialog } from './dialogs'
import { StatusBadge } from './StatusBadge'
import { type Ticket, useTicket } from './tickets'

export function TicketPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const ticket = useTicket(id)
  // Back keeps the filters of the list; a ticket opened from a link has no list behind it.
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/tickets'))

  return (
    <section>
      <button type="button" onClick={back} className="flex items-center gap-2 text-muted text-sm hover:text-text">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Retour
      </button>
      {ticket.isPending ? (
        <p role="status" className="mt-6 text-muted">
          Chargement du ticket…
        </p>
      ) : ticket.isError ? (
        <p role="alert" className="mt-6 rounded-xl bg-danger-soft p-4 text-danger">
          {ticket.error.message}
        </p>
      ) : (
        <Details key={ticket.data.id} ticket={ticket.data} />
      )}
    </section>
  )
}

function Details({ ticket }: { ticket: Ticket }) {
  const [dialog, setDialog] = useState<'cancel' | 'refund' | null>(null)
  const close = () => setDialog(null)
  // The same rules as the API, so a button that would be refused is not offered.
  const canCancel = ticket.kind === 'sale' && ticket.status === 'completed' && ticket.refunds.length === 0
  const canRefund = ticket.items.some((item) => item.refundable > 0)

  return (
    <>
      <header className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 font-semibold text-2xl">
            Ticket {ticket.code}
            <StatusBadge ticket={ticket} />
          </h1>
          <p className="mt-1.5 text-muted text-sm">
            {formatDateTime(ticket.createdAt)} · {ticket.employeeName}
          </p>
        </div>
        <div className="flex gap-3">
          {canCancel && (
            <button
              type="button"
              onClick={() => setDialog('cancel')}
              className="rounded-lg border border-border px-5 py-2.5 font-medium text-danger text-sm hover:border-danger"
            >
              Annuler la vente
            </button>
          )}
          {canRefund && (
            <button
              type="button"
              onClick={() => setDialog('refund')}
              className="rounded-lg bg-primary px-5 py-2.5 font-medium text-sm text-white hover:bg-primary-hover"
            >
              Rembourser
            </button>
          )}
        </div>
      </header>

      {ticket.status === 'cancelled' && ticket.cancelledAt && (
        <p className="mt-6 rounded-xl bg-danger-soft p-4 text-danger text-sm">
          Annulée le {formatDateTime(ticket.cancelledAt)} par {ticket.cancelledByName}. Motif : {ticket.cancelReason}
        </p>
      )}
      {ticket.refundOf && (
        <p className="mt-6 rounded-xl bg-warning-soft p-4 text-sm">
          Remboursement de la vente{' '}
          <Link to={`/tickets/${ticket.refundOf.id}`} className="font-medium text-primary hover:underline">
            {ticket.refundOf.code}
          </Link>
        </p>
      )}

      <div className="mt-8 grid grid-cols-1 gap-8 xl:grid-cols-[1fr_22rem]">
        <div className="min-w-0 rounded-2xl border border-border p-6">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className="pb-3 font-medium">
                  Article
                </th>
                <th scope="col" className="pr-3 pb-3 text-right font-medium">
                  Qté × Prix
                </th>
                <th scope="col" className="pb-3 text-right font-medium">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {ticket.items.map((item) => (
                <tr key={item.productId}>
                  <td className="py-3 pr-3">{item.name}</td>
                  <td className="py-3 pr-3 text-right text-muted">
                    {formatQuantity(item.quantity)}
                    {item.soldBy === 'weight' && ' kg'} × {formatHtg(item.unitPriceCents)}
                  </td>
                  <td className="whitespace-nowrap py-3 text-right font-medium">{formatHtg(item.lineTotalCents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-border border-t font-semibold text-base">
                <th scope="row" colSpan={2} className="pt-4">
                  Total
                </th>
                <td className="whitespace-nowrap pt-4 text-right">{formatHtg(ticket.totalCents)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <aside className="flex flex-col gap-6">
          <Panel title={ticket.kind === 'refund' ? 'Argent rendu' : 'Paiements'}>
            {ticket.payments.length === 0 && <p className="text-muted text-sm">Aucun paiement.</p>}
            {ticket.payments.map((p) => (
              <div key={p.id} className="text-sm">
                <Line label={p.name} value={formatHtg(p.amountCents)} strong />
                {p.tenderedCents !== null && <Line label="Reçu du client" value={formatHtg(p.tenderedCents)} />}
                {p.changeCents > 0 && <Line label="Monnaie rendue" value={formatHtg(p.changeCents)} />}
              </div>
            ))}
            {ticket.roundingCents !== 0 && <Line label="Arrondi espèces" value={formatHtg(ticket.roundingCents)} />}
          </Panel>
          {ticket.refunds.length > 0 && (
            <Panel title="Remboursements">
              {ticket.refunds.map((r) => (
                <div key={r.id} className="flex justify-between gap-3 text-sm">
                  <span>
                    <Link to={`/tickets/${r.id}`} className="font-medium text-primary hover:underline">
                      {r.code}
                    </Link>
                    <span className="block text-muted text-xs">{formatDateTime(r.createdAt)}</span>
                  </span>
                  <span className="font-semibold">−{formatHtg(r.totalCents)}</span>
                </div>
              ))}
            </Panel>
          )}
        </aside>
      </div>

      {dialog === 'cancel' && <CancelDialog ticket={ticket} onClose={close} />}
      {dialog === 'refund' && <RefundDialog ticket={ticket} onClose={close} />}
    </>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface-muted p-6">
      <h2 className="mb-4 font-semibold text-lg">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 text-sm ${strong ? 'font-semibold' : 'mt-1 text-muted'}`}>
      <span>{label}</span>
      <span>{value}</span>
    </p>
  )
}
