import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { formatHtg, formatQuantity, lineTotalCents } from '../lib/format'
import { type Ticket, useCancelTicket, usePaymentMethods, useRefundTicket } from './tickets'

const fieldClass = 'w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-sm outline-none focus:border-primary'

type ModalProps = {
  title: string
  confirm: string
  danger?: boolean
  ready: boolean
  pending: boolean
  error: Error | null
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}

/** The browser's own <dialog>: focus trap, Escape and the dimmed page come for free. */
function Modal({ title, confirm, danger, ready, pending, error, onSubmit, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => pending && event.preventDefault()}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-border bg-surface p-7 text-text backdrop:bg-black/50"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !pending) onSubmit()
        }}
      >
        <h2 id={titleId} className="font-semibold text-xl">
          {title}
        </h2>
        {children}
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-danger-soft p-3 text-danger text-sm">
            {error.message}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={pending} className="rounded-lg border border-border px-5 py-2.5 font-medium text-sm">
            Retour
          </button>
          <button
            type="submit"
            disabled={!ready || pending}
            className={`rounded-lg px-5 py-2.5 font-medium text-sm text-white disabled:opacity-50 ${danger ? 'bg-danger' : 'bg-primary hover:bg-primary-hover'}`}
          >
            {pending ? 'Envoi…' : confirm}
          </button>
        </div>
      </form>
    </dialog>
  )
}

type DialogProps = { ticket: Ticket; onClose: () => void }

export function CancelDialog({ ticket, onClose }: DialogProps) {
  const [reason, setReason] = useState('')
  const cancel = useCancelTicket(ticket.id)
  return (
    <Modal
      title="Annuler la vente"
      confirm="Confirmer l’annulation"
      danger
      ready={reason.trim() !== ''}
      pending={cancel.isPending}
      error={cancel.error}
      onSubmit={() => cancel.mutate({ reason: reason.trim() }, { onSuccess: onClose })}
      onClose={onClose}
    >
      <p className="mt-2 text-muted text-sm">
        Les articles reviennent en stock et la vente sort des chiffres. Si le client a déjà payé {formatHtg(ticket.totalCents)}, rendez-lui l’argent
        vous-même : l’annulation ne le fait pas.
      </p>
      <label className="mt-5 block font-medium text-sm">
        Motif
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className={`${fieldClass} mt-2 font-normal`} />
      </label>
    </Modal>
  )
}

export function RefundDialog({ ticket, onClose }: DialogProps) {
  const lines = ticket.items.filter((item) => item.refundable > 0)
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [methodId, setMethodId] = useState<number | null>(null)
  // One id per opened window: sending again after a lost answer never pays the customer twice.
  const [clientId] = useState(() => crypto.randomUUID())
  const refund = useRefundTicket(ticket.id)

  // The API cannot pay back mobile money yet, so it is not offered.
  const methods = usePaymentMethods().data?.paymentMethods.filter((m) => m.kind !== 'mobile') ?? []
  const method = methods.find((m) => m.id === methodId) ?? methods.find((m) => m.kind === 'cash') ?? methods[0]

  const chosen = lines.map((line) => ({ line, quantity: Number(quantities[line.productId] || 0) }))
  const valid = chosen.every(
    ({ line, quantity }) => quantity >= 0 && quantity <= line.refundable && (line.soldBy === 'weight' || Number.isInteger(quantity)),
  )
  const items = chosen.filter((c) => c.quantity > 0)
  const total = items.reduce((sum, { line, quantity }) => sum + lineTotalCents(line.unitPriceCents, quantity), 0)

  return (
    <Modal
      title="Rembourser"
      confirm={valid && total > 0 ? `Rembourser ${formatHtg(total)}` : 'Rembourser'}
      ready={valid && items.length > 0 && method !== undefined}
      pending={refund.isPending}
      error={refund.error}
      onSubmit={() =>
        method &&
        refund.mutate(
          { clientId, methodId: method.id, items: items.map(({ line, quantity }) => ({ productId: line.productId, quantity })) },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    >
      <div className="mt-2 flex items-center justify-between gap-3 text-sm">
        <p className="text-muted">Quantités rendues par le client. Elles reviennent en stock.</p>
        <button
          type="button"
          onClick={() => setQuantities(Object.fromEntries(lines.map((l) => [l.productId, String(l.refundable)])))}
          className="shrink-0 font-medium text-primary hover:underline"
        >
          Tout rembourser
        </button>
      </div>
      <ul className="mt-5 flex flex-col gap-3">
        {lines.map((line) => (
          <li key={line.productId}>
            <label className="flex items-center justify-between gap-4 text-sm">
              <span>
                <span className="block font-medium">{line.name}</span>
                <span className="text-muted text-xs">
                  {formatHtg(line.unitPriceCents)} · au plus {formatQuantity(line.refundable)}
                  {line.soldBy === 'weight' && ' kg'}
                </span>
              </span>
              <input
                type="number"
                min={0}
                max={line.refundable}
                step={line.soldBy === 'weight' ? 0.001 : 1}
                placeholder="0"
                value={quantities[line.productId] ?? ''}
                onChange={(e) => setQuantities({ ...quantities, [line.productId]: e.target.value })}
                className={`${fieldClass} max-w-24 text-right`}
              />
            </label>
          </li>
        ))}
      </ul>
      <label className="mt-5 block font-medium text-sm">
        Rendre l’argent en
        <select value={method?.id ?? ''} onChange={(e) => setMethodId(Number(e.target.value))} className={`${fieldClass} mt-2 font-normal`}>
          {methods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {method?.kind === 'cash' && <p className="mt-2 text-muted text-xs">En espèces, le montant est arrondi aux pièces en circulation.</p>}
    </Modal>
  )
}
