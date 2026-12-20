import { useState } from 'react'
import { useRight } from '../auth/rights'
import { formatHtg, formatQuantity, plural, refundWithTaxes } from '../lib/format'
import { toast } from '../lib/toast'
import { linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Stepper } from '../ui/Stepper'
import { type Ticket, useCancelTicket, usePaymentMethods, useRefundTicket, withOptions } from './tickets'

type DialogProps = { ticket: Ticket; onClose: () => void }

export function CancelDialog({ ticket, onClose }: DialogProps) {
  const [reason, setReason] = useState('')
  const cancel = useCancelTicket(ticket.id)
  const approval = useRight('cancel')
  const onCard = ticket.payments.filter((p) => p.kind === 'store_card').reduce((sum, p) => sum + p.amountCents, 0)
  const inPoints = ticket.pointsRefundableCents
  const byHand = ticket.totalCents - onCard - inPoints
  return (
    <Modal
      title="Annuler cette vente ?"
      confirm="Annuler la vente"
      danger
      ready={reason.trim() !== '' && approval.ready}
      pending={cancel.isPending}
      error={cancel.error}
      onSubmit={() =>
        cancel.mutate(
          { reason: reason.trim(), ...approval.body },
          {
            onSuccess: () => {
              toast('Vente annulée')
              onClose()
            },
          },
        )
      }
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">
        Les articles reviennent en stock et la vente sort des totaux. Le ticket reste visible.
        {onCard > 0 && ` ${formatHtg(onCard)} retournent seuls sur la carte du client.`}
        {inPoints > 0 && ` ${plural(inPoints / 100, 'point')} retournent seuls chez le client.`}
        {byHand > 0 && ` Si le client a déjà payé ${formatHtg(byHand)}, rendez-lui l’argent vous-même.`}
      </p>
      <div className="grid gap-5">
        <Field label="Motif">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            placeholder="Exemple : erreur de saisie"
            className={fieldClass}
          />
        </Field>
        {approval.field}
      </div>
    </Modal>
  )
}

export function RefundDialog({ ticket, onClose, onRefunded }: DialogProps & { onRefunded: (refundId: number) => void }) {
  const lines = ticket.items.filter((item) => item.refundable > 0)
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [methodId, setMethodId] = useState<number | null>(null)
  // One id per opened window: sending again after a lost answer never pays the customer twice.
  const [clientId] = useState(() => crypto.randomUUID())
  const refund = useRefundTicket(ticket.id)
  const approval = useRight('refund')

  // For what a store card did not pay. The API cannot pay back mobile money yet, so it is not offered.
  const methods = usePaymentMethods().data?.paymentMethods.filter((m) => m.kind !== 'mobile' && m.kind !== 'store_card' && m.kind !== 'points') ?? []
  const method = methods.find((m) => m.id === methodId) ?? methods.find((m) => m.kind === 'cash') ?? methods[0]

  const chosen = lines.map((line) => ({ line, quantity: Number(quantities[line.lineId] || 0) }))
  const valid = chosen.every(
    ({ line, quantity }) => quantity >= 0 && quantity <= line.refundable && (line.soldBy === 'weight' || Number.isInteger(quantity)),
  )
  const items = chosen.filter((c) => c.quantity > 0)
  const total = items.reduce((sum, { line, quantity }) => sum + refundWithTaxes(line, quantity), 0)
  const points = Math.floor(Math.min(total, ticket.pointsRefundableCents) / 100) // whole points, like the API
  const toCard = Math.min(total - points * 100, ticket.cardRefundableCents)
  const alone = points * 100 + toCard
  const byHand = total - alone
  const askMethod = alone === 0 || byHand > 0

  return (
    <Modal
      title="Rembourser"
      confirm={valid && total > 0 ? `Rembourser ${formatHtg(total)}` : 'Rembourser'}
      ready={valid && items.length > 0 && method !== undefined && approval.ready}
      pending={refund.isPending}
      error={refund.error}
      onSubmit={() =>
        method &&
        refund.mutate(
          {
            clientId,
            methodId: method.id,
            ...approval.body,
            items: items.map(({ line, quantity }) => ({ productId: line.productId, lineId: line.lineId, quantity })),
          },
          {
            onSuccess: (done) => {
              toast('Remboursement enregistré')
              onClose()
              onRefunded(done.id)
            },
          },
        )
      }
      onClose={onClose}
    >
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-muted">Ce que le client rapporte.{ticket.discounts.length > 0 && ' La remise est déjà déduite.'}</p>
        <button
          type="button"
          onClick={() => setQuantities(Object.fromEntries(lines.map((l) => [l.lineId, String(l.refundable)])))}
          className={`${linkClass} shrink-0`}
        >
          Tout rembourser
        </button>
      </div>
      <ul className="mt-3 mb-5">
        {lines.map((line) => (
          <li key={line.lineId} className="flex items-center justify-between gap-4 border-border border-b py-2.5">
            <span className="min-w-0">
              {withOptions(line)}
              <span className="block text-muted">
                {formatHtg(line.unitPriceCents)}, au plus {formatQuantity(line.refundable)}
                {line.soldBy === 'weight' && ' kg'}
              </span>
            </span>
            <Stepper
              name={withOptions(line)}
              value={quantities[line.lineId] ?? ''}
              max={line.refundable}
              step={line.soldBy === 'weight' ? 0.001 : 1}
              onChange={(quantity) => setQuantities({ ...quantities, [line.lineId]: quantity })}
            />
          </li>
        ))}
      </ul>
      {points > 0 && <p className="mb-4 font-semibold">{plural(points, 'point')} retournent seuls chez le client.</p>}
      {toCard > 0 && <p className="mb-4 font-semibold">{formatHtg(toCard)} retournent seuls sur la carte du client.</p>}
      {askMethod && (
        <Field label={alone > 0 ? `Rendre les ${formatHtg(byHand)} qui restent en` : 'Rendre l’argent en'}>
          <select value={method?.id ?? ''} onChange={(e) => setMethodId(Number(e.target.value))} className={fieldClass}>
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {askMethod && method?.kind === 'cash' && (
        <p className="mt-2 text-muted text-sm">En espèces, le montant est arrondi aux pièces en circulation.</p>
      )}
      {approval.field && <div className="mt-5">{approval.field}</div>}
    </Modal>
  )
}
