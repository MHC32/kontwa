import { useState } from 'react'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { formatHtg, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { usePaymentMethods } from '../tickets/tickets'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Movement, type NewChip, type StoreCard, useBlockCard, useCancelTopUp, useReplaceCard, useTopUp } from './cards'

type DialogProps = { card: StoreCard; onClose: () => void }

export function TopUpDialog({ card, onClose }: DialogProps) {
  const [amount, setAmount] = useState('')
  const [methodId, setMethodId] = useState<number | null>(null)
  // One id per opened window: sending again after a lost answer never credits the card twice.
  const [clientId] = useState(() => crypto.randomUUID())
  const topUp = useTopUp(card.id)
  // Same rule as the API: mobile money needs its own accepted payment, and a card cannot fill a card.
  const methods = usePaymentMethods().data?.paymentMethods.filter((m) => m.kind !== 'mobile' && m.kind !== 'store_card' && m.kind !== 'points') ?? []
  const method = methods.find((m) => m.id === methodId) ?? methods[0]
  const amountCents = parseDecimal(amount, 2) ?? 0
  return (
    <Modal
      title="Recharger la carte"
      confirm={amountCents > 0 ? `Ajouter ${formatHtg(amountCents)}` : 'Ajouter'}
      ready={amountCents > 0 && method !== undefined}
      pending={topUp.isPending}
      error={topUp.error}
      onSubmit={() =>
        method &&
        topUp.mutate(
          { clientId, amountCents, methodId: method.id },
          {
            onSuccess: ({ balanceCents }) => {
              toast(`Nouveau solde : ${formatHtg(balanceCents)}`)
              onClose()
            },
          },
        )
      }
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">Prenez d’abord l’argent du client, puis confirmez.</p>
      <div className="flex flex-col gap-5">
        <Field label="Montant reçu (HTG)">
          <input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} className={`${fieldClass} text-2xl`} />
        </Field>
        <Field label="Le client a payé en">
          <select value={method?.id ?? ''} onChange={(e) => setMethodId(Number(e.target.value))} className={fieldClass}>
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  )
}

type ReasonProps = { reason: string; onChange: (reason: string) => void; placeholder: string }

/** Written in the card's history, beside the name of who does it. */
const Reason = ({ reason, onChange, placeholder }: ReasonProps) => (
  <Field label="Motif">
    <input required maxLength={200} value={reason} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={fieldClass} />
  </Field>
)

export function CancelTopUpDialog({ card, topUp, onClose }: DialogProps & { topUp: Movement }) {
  const [reason, setReason] = useState('')
  const cancel = useCancelTopUp(card.id, topUp.id)
  return (
    <Modal
      title="Annuler cette recharge ?"
      confirm="Annuler la recharge"
      danger
      ready={reason.trim() !== ''}
      pending={cancel.isPending}
      error={cancel.error}
      onSubmit={() =>
        cancel.mutate(reason.trim(), {
          onSuccess: ({ balanceCents }) => {
            toast(`Nouveau solde : ${formatHtg(balanceCents)}`)
            onClose()
          },
        })
      }
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">
        {formatHtg(topUp.amountCents)} sortent de la carte. Si le client avait payé, rendez-lui l’argent. La recharge reste visible, avec votre nom.
      </p>
      <Reason reason={reason} onChange={setReason} placeholder="Exemple : montant mal tapé" />
    </Modal>
  )
}

export function BlockDialog({ card, onClose }: DialogProps) {
  const [reason, setReason] = useState('')
  const block = useBlockCard(card.id)
  return (
    <Modal
      title="Bloquer cette carte ?"
      confirm="Bloquer la carte"
      danger
      ready={reason.trim() !== ''}
      pending={block.isPending}
      error={block.error}
      onSubmit={() =>
        block.mutate(reason.trim(), {
          onSuccess: () => {
            toast('Carte bloquée')
            onClose()
          },
        })
      }
      onClose={onClose}
    >
      <p className="mt-2 text-muted">
        Pour une carte perdue ou volée : elle ne paie plus, tout de suite. {card.holderName} garde ses {formatHtg(card.balanceCents)}, à retrouver sur
        une carte de remplacement.
      </p>
      <div className="mt-5">
        <Reason reason={reason} onChange={setReason} placeholder="Exemple : carte perdue" />
      </div>
    </Modal>
  )
}

export function ReplaceDialog({ card, onClose, onReplaced }: DialogProps & { onReplaced: (chip: NewChip) => void }) {
  const [pin, setPin] = useState('')
  const [reason, setReason] = useState('')
  const replace = useReplaceCard(card.id)
  return (
    <Modal
      title="Remplacer la carte"
      confirm="Continuer"
      ready={/^\d{4}$/.test(pin) && reason.trim() !== ''}
      pending={replace.isPending}
      error={replace.error}
      onSubmit={() => replace.mutate({ pin, reason: reason.trim() }, { onSuccess: onReplaced })}
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">
        Carte perdue, puce abîmée ou PIN oublié. Le solde de {formatHtg(card.balanceCents)} passe sur la nouvelle carte et l’ancienne ne marche plus.
      </p>
      <div className="mb-5">
        <Reason reason={reason} onChange={setReason} placeholder="Exemple : PIN oublié" />
      </div>
      <Field label="Nouveau PIN (4 chiffres)" hint="Le client le choisit et le tape lui-même.">
        <input
          {...PIN_INPUT}
          required
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          className={`${fieldClass} text-center text-2xl tracking-[.5em]`}
        />
      </Field>
    </Modal>
  )
}
