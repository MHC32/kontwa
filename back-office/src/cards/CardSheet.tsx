import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { useHasRight } from '../auth/rights'
import type { CustomerDetail } from '../customers/customers'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { formatAmount, formatDateTime, formatHtg } from '../lib/format'
import { toast } from '../lib/toast'
import { useCardRule, useCardRules } from '../settings/settings'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type CardEvent, lookupCard, type Movement, type NewChip, useCard, useCreateCard } from './cards'
import { DesignPicker } from './DesignPicker'
import { DEFAULT_DESIGN, type DesignId } from './designs'
import { BlockDialog, CancelTopUpDialog, ReplaceDialog } from './dialogs'
import { PlasticCard } from './PlasticCard'
import { ReadCard, WriteCard } from './TapZone'

/** For a customer already known, or a new one written down at the same time. */
export function NewCardSheet({ customer, onClose }: { customer?: CustomerDetail; onClose: () => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [reason, setReason] = useState('')
  const [pin, setPin] = useState('')
  const [chosen, setChosen] = useState<DesignId>() // none: the API prints the store's own
  const rules = useCardRules()
  const design = chosen ?? rules.data?.design ?? DEFAULT_DESIGN
  const create = useCreateCard()
  const rule = useCardRule().data?.rule
  // A new customer has bought nothing yet, so only a free card is theirs by right.
  const gift = customer ? !customer.progress.earned : rule !== undefined && rule !== 'free'
  const who = customer ? { customerId: customer.id } : { holderName: name.trim(), ...(phone.trim() && { phone: phone.trim() }) }
  const holderName = customer?.fullName ?? name
  if (create.data) return <WriteSheet chip={create.data} onClose={onClose} />
  return (
    <Sheet
      title="Nouvelle carte"
      onClose={onClose}
      top={<p className="mt-1 text-on-soft">Le client la passe pour être reconnu et payer avec ses points.</p>}
    >
      <SheetForm
        onSubmit={() =>
          !create.isPending && create.mutate({ ...who, pin, ...(chosen && { design: chosen }), ...(gift && { offeredReason: reason.trim() }) })
        }
        footer={
          <Button type="submit" variant="main" pending={create.isPending} className="flex-1">
            Créer la carte
          </Button>
        }
      >
        {create.error && <Alert>{create.error.message}</Alert>}
        <PlasticCard
          card={{
            holderName: holderName || 'Nom du client',
            cardNumber: '9509••••••••',
            customerNumber: customer?.number ?? null,
            design,
            status: 'active',
          }}
        />
        {!customer && (
          <>
            <Field label="Nom du client">
              <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
            </Field>
            <Field label="Téléphone (facultatif)" hint="Déjà client ? Ouvrez plutôt sa fiche dans « Clients ».">
              <input type="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} className={fieldClass} />
            </Field>
          </>
        )}
        {gift && (
          <Field label="Pourquoi offrir cette carte ?" hint="Le client ne l’a pas encore gagnée. Le motif reste dans la vie de la carte.">
            <input required maxLength={150} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
          </Field>
        )}
        <Field label="PIN de la carte (4 chiffres)" hint="Choisi par le client. Demandé pour les gros montants.">
          <input {...PIN_INPUT} required value={pin} onChange={(e) => setPin(e.target.value)} className={fieldClass} />
        </Field>
        <DesignPicker legend="Style de la carte" value={design} onChange={setChosen} />
      </SheetForm>
    </Sheet>
  )
}

/** The step between the server and the chip: until it is done, the card exists but nobody can pay with it. */
function WriteSheet({ chip, onClose }: { chip: NewChip; onClose: () => void }) {
  return (
    <Sheet title="Écrire la carte" onClose={onClose}>
      <div className="flex flex-col gap-6 px-7 py-6">
        <PlasticCard card={chip} />
        <WriteCard
          token={chip.token}
          label={chip.holderName}
          onWritten={() => {
            toast('Carte prête')
            onClose()
          }}
        />
        <p className="text-muted">Si vous fermez avant d’écrire la puce, rien n’est perdu : ouvrez la carte et choisissez « Remplacer ».</p>
      </div>
    </Sheet>
  )
}

/** Tap a card to open it: the quickest way to tell a customer what is left. */
export function FindCardSheet({ onClose, onFound }: { onClose: () => void; onFound: (id: number) => void }) {
  const find = useMutation({ mutationFn: lookupCard, onSuccess: (card) => onFound(card.id) })
  return (
    <Sheet title="Lire une carte" onClose={onClose}>
      <div className="flex flex-col gap-5 px-7 py-6">
        <ReadCard disabled={find.isPending} onToken={find.mutate} />
        {find.error && <Alert>{find.error.message}</Alert>}
      </div>
    </Sheet>
  )
}

export function CardSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const card = useCard(id)
  const [dialog, setDialog] = useState<'block' | 'replace' | null>(null)
  const mayChange = useHasRight('customers')
  const [chip, setChip] = useState<NewChip | null>(null)
  const [cancelling, setCancelling] = useState<Movement | null>(null)
  const closeDialog = () => setDialog(null)
  if (chip) return <WriteSheet chip={chip} onClose={onClose} />
  if (!card.data) {
    return (
      <Sheet title="Carte" onClose={onClose}>
        <div className="p-7">{card.error ? <Alert>{card.error.message}</Alert> : <Loading>Chargement de la carte…</Loading>}</div>
      </Sheet>
    )
  }
  const blocked = card.data.status === 'blocked'
  // Top-ups left the screens: stored money is the central bank's business. A card that already holds some still pays with it.
  const money = card.data.balanceCents !== 0 || card.data.movements.length > 0
  return (
    <Sheet title={card.data.holderName} onClose={onClose}>
      <div className="flex flex-col gap-6 px-7 py-6">
        <PlasticCard card={card.data} />
        <Link to={`/clients/${card.data.customerId}`} className={`self-start ${linkClass}`}>
          Voir la fiche du client
        </Link>
        {money ? (
          <p>
            <span className="block text-muted">Solde</span>
            <strong className="font-display text-[2rem] tabular-nums leading-tight">{formatHtg(card.data.balanceCents)}</strong>
          </p>
        ) : (
          <p className="text-muted">Le client passe cette carte à la caisse : elle dit qui il est, et il paie avec ses points.</p>
        )}
        {mayChange && (
          <div className="flex flex-wrap gap-3 *:flex-1">
            <Button variant={blocked ? 'main' : 'line'} onClick={() => setDialog('replace')}>
              Remplacer
            </Button>
            {!blocked && (
              <Button variant="danger-line" onClick={() => setDialog('block')}>
                Bloquer
              </Button>
            )}
          </div>
        )}
        {blocked && (
          <p className="text-muted">Plus personne ne peut payer avec cette carte. Le solde reste au client : remplacez-la pour le lui rendre.</p>
        )}
        {card.data.movements.length > 0 && (
          <section>
            <h3 className="font-bold font-display text-xl">Mouvements</h3>
            <ul className="mt-2">
              {card.data.movements.map((m) => (
                <MovementLine key={m.id} movement={m} onCancel={mayChange ? () => setCancelling(m) : undefined} />
              ))}
            </ul>
          </section>
        )}
        {card.data.events.length > 0 && (
          <section>
            <h3 className="font-bold font-display text-xl">Vie de la carte</h3>
            <ul className="mt-2">
              {card.data.events.map((e) => (
                <EventLine key={e.id} event={e} />
              ))}
            </ul>
          </section>
        )}
      </div>
      {cancelling && <CancelTopUpDialog card={card.data} topUp={cancelling} onClose={() => setCancelling(null)} />}
      {dialog === 'block' && <BlockDialog card={card.data} onClose={closeDialog} />}
      {dialog === 'replace' && <ReplaceDialog card={card.data} onClose={closeDialog} onReplaced={setChip} />}
    </Sheet>
  )
}

const KIND_LABEL: Record<Movement['kind'], string> = {
  top_up: 'Recharge',
  top_up_reversal: 'Recharge annulée',
  payment: 'Paiement',
  refund: 'Remboursement',
  cancel: 'Vente annulée',
}

function MovementLine({ movement: m, onCancel }: { movement: Movement; onCancel: (() => void) | undefined }) {
  return (
    <li className="flex justify-between gap-4 border-border border-b py-3">
      <span className="min-w-0">
        <strong className="block">{KIND_LABEL[m.kind]}</strong>
        <span className="text-muted text-sm">
          {formatDateTime(m.createdAt)}, {m.employeeName}
          {m.ticketId && (
            <>
              {' '}
              <Link to={`/tickets/${m.ticketId}`} className={linkClass}>
                {m.ticketCode}
              </Link>
            </>
          )}
          {m.reason && <span className="block">Motif : {m.reason}</span>}
        </span>
        {onCancel && m.kind === 'top_up' && !m.reversed && (
          <button type="button" onClick={onCancel} className={`block text-sm ${linkClass}`}>
            Annuler cette recharge
          </button>
        )}
      </span>
      <span className="whitespace-nowrap text-right tabular-nums">
        <strong className={`block ${m.amountCents > 0 ? 'text-success' : ''}`}>
          {m.amountCents > 0 && '+'}
          {formatAmount(m.amountCents)}
        </strong>
        <span className="text-muted text-sm">reste {formatAmount(m.balanceAfterCents)}</span>
      </span>
    </li>
  )
}

const EVENT_LABEL: Record<CardEvent['kind'], string> = {
  created: 'Carte créée',
  blocked: 'Carte bloquée',
  replaced: 'Carte remplacée',
  pin_blocked: 'Bloquée après 5 PIN incorrects',
}

/** Who touched the card, and why: what the owner reads when a customer complains. */
const EventLine = ({ event: e }: { event: CardEvent }) => (
  <li className="border-border border-b py-3">
    <strong className="block">{EVENT_LABEL[e.kind]}</strong>
    <span className="text-muted text-sm">
      {formatDateTime(e.createdAt)}
      {e.employeeName && `, ${e.employeeName}`}
      {e.reason && <span className="block">{e.kind === 'created' ? e.reason : `Motif : ${e.reason}`}</span>}
    </span>
  </li>
)
