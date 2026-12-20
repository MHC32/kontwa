import { useState } from 'react'
import { useRight } from '../auth/rights'
import { AMOUNT } from '../catalog/inputs'
import { formatHtg, parseDecimal } from '../lib/format'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Segmented } from '../ui/Segmented'
import { type Shift, useCloseShift, useMoveCash, useOpenShift } from './shifts'

export const gapWords = (gapCents: number) =>
  gapCents === 0 ? 'Caisse juste' : `${gapCents < 0 ? 'Il manque' : 'En trop :'} ${formatHtg(Math.abs(gapCents))}`

export function OpenDialog({ onClose, onOpened }: { onClose: () => void; onOpened: (id: number) => void }) {
  const [text, setText] = useState('')
  const open = useOpenShift()
  const once = useSendOnce()
  const floatCents = parseDecimal(text, 2)
  return (
    <Modal
      title="Ouvrir ma caisse"
      confirm="Ouvrir"
      ready={floatCents !== null}
      pending={open.isPending}
      error={open.error}
      onClose={onClose}
      onSubmit={() => {
        if (floatCents === null) return
        open.mutate(
          { clientId: once.idFor(floatCents), floatCents },
          {
            onSuccess: (shift) => {
              toast('Caisse ouverte')
              onOpened(shift.id)
            },
          },
        )
      }}
    >
      <p className="mt-2 mb-5 text-muted">Comptez la monnaie mise dans le tiroir avant la première vente.</p>
      <Field label="Fond de caisse (HTG)" hint="Écrivez 0 si le tiroir est vide.">
        <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
      </Field>
    </Modal>
  )
}

export function MoveDialog({ shift, onClose }: { shift: Pick<Shift, 'id'>; onClose: () => void }) {
  const [way, setWay] = useState<'out' | 'in'>('out')
  const [text, setText] = useState('')
  const [reason, setReason] = useState('')
  const move = useMoveCash(shift.id)
  const approval = useRight('cash')
  const once = useSendOnce()
  const cents = parseDecimal(text, 2)
  return (
    <Modal
      title="Argent sans vente"
      confirm="Enregistrer"
      ready={!!cents && reason.trim() !== '' && approval.ready}
      pending={move.isPending}
      error={move.error}
      onClose={onClose}
      onSubmit={() => {
        if (!cents) return
        const body = { amountCents: way === 'out' ? -cents : cents, reason: reason.trim() }
        move.mutate(
          { clientId: once.idFor(body), ...body, ...approval.body },
          {
            onSuccess: () => {
              toast(way === 'out' ? 'Sortie enregistrée' : 'Entrée enregistrée')
              onClose()
            },
          },
        )
      }}
    >
      <p className="mt-2 mb-5 text-muted">
        Une livraison payée avec la caisse, de la monnaie apportée : écrivez-le, sinon la caisse semblera fausse.
      </p>
      <div className="grid gap-5">
        <Segmented
          legend="Sens"
          options={[
            { id: 'out', label: 'Sort du tiroir' },
            { id: 'in', label: 'Entre dans le tiroir' },
          ]}
          value={way}
          onChange={setWay}
        />
        <Field label="Montant (HTG)">
          <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Pourquoi ?">
          <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
        </Field>
        {approval.field}
      </div>
    </Modal>
  )
}

/** `expectedCents` is missing for a seller: they count first, then learn what the drawer should have held. */
type Closing = Pick<Shift, 'id' | 'employeeName'> & { expectedCents?: number }

export function CloseDialog({ shift, onClose }: { shift: Closing; onClose: () => void }) {
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const close = useCloseShift(shift.id)
  const counted = parseDecimal(text, 2)
  return (
    <Modal
      title={`Fermer la caisse de ${shift.employeeName}`}
      confirm="Fermer la caisse"
      ready={counted !== null}
      pending={close.isPending}
      error={close.error}
      onClose={onClose}
      onSubmit={() =>
        counted !== null &&
        close.mutate(
          { countedCents: counted, note: note.trim() },
          {
            onSuccess: (done) => {
              toast(gapWords(done.gapCents ?? 0))
              onClose()
            },
          },
        )
      }
    >
      <p className="mt-2 mb-5 text-muted">Comptez tout l’argent du tiroir, fond de caisse compris. Une caisse fermée ne se rouvre pas.</p>
      <div className="grid gap-5">
        <Field
          label="Argent compté (HTG)"
          hint={counted === null || shift.expectedCents === undefined ? undefined : `${gapWords(counted - shift.expectedCents)}.`}
        >
          <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Remarque (facultatif)">
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}
