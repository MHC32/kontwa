import { useState } from 'react'
import { useMe } from '../auth/session'
import { formatMinutes } from '../lib/format'
import { fromHaitiClock, haitiClock } from '../lib/period'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { useEmployees } from './employees'
import { type Timecard, useRemoveHours, useSaveHours } from './hours'

/** Adds a day that was never clocked, or corrects one. `card` is null for a new one. */
export function HoursDialog({ card, onClose }: { card: Timecard | null; onClose: () => void }) {
  const me = useMe().data
  const employees = useEmployees()
  const [employeeId, setEmployeeId] = useState(card ? String(card.employeeId) : '')
  const [start, setStart] = useState(card ? haitiClock(new Date(card.inAt)) : '')
  const [end, setEnd] = useState(card?.outAt ? haitiClock(new Date(card.outAt)) : '')
  const [reason, setReason] = useState('')
  const save = useSaveHours(card?.id ?? null)
  const minutes = start && end ? (fromHaitiClock(end).getTime() - fromHaitiClock(start).getTime()) / 60_000 : null
  const fits = minutes !== null && minutes > 0 && minutes <= 24 * 60
  // The same rule as the API: the owner for everyone, a manager for the sellers.
  const people = employees.data?.employees.filter((e) => e.status === 'active' && (me?.role === 'owner' || e.role === 'seller')) ?? []
  return (
    <Modal
      title={card ? `Corriger les heures de ${card.employeeName}` : 'Ajouter des heures'}
      confirm="Enregistrer"
      ready={employeeId !== '' && fits && reason.trim() !== ''}
      pending={save.isPending}
      error={save.error}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          {
            employeeId: Number(employeeId),
            inAt: fromHaitiClock(start).toISOString(),
            outAt: fromHaitiClock(end).toISOString(),
            reason: reason.trim(),
          },
          {
            onSuccess: () => {
              toast(card ? 'Heures corrigées' : 'Heures ajoutées')
              onClose()
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-5">
        {!card && (
          <Field label="Employé">
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={fieldClass}>
              <option value="">Choisir…</option>
              {people.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Arrivée">
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={fieldClass} />
        </Field>
        <Field
          label="Départ"
          hint={minutes === null ? undefined : fits ? `${formatMinutes(minutes)} de travail.` : 'Le départ vient après l’arrivée, 24 heures au plus.'}
        >
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Pourquoi ?" hint="La raison et votre nom restent dans l’historique.">
          <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

export function RemoveHoursDialog({ card, onClose }: { card: Timecard; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const remove = useRemoveHours(card.id)
  return (
    <Modal
      title={`Retirer ces heures de ${card.employeeName}`}
      confirm="Retirer"
      danger
      ready={reason.trim() !== ''}
      pending={remove.isPending}
      error={remove.error}
      onClose={onClose}
      onSubmit={() =>
        remove.mutate(reason.trim(), {
          onSuccess: () => {
            toast('Heures retirées')
            onClose()
          },
        })
      }
    >
      <p className="mt-2 mb-5 text-muted">Elles ne comptent plus dans le total.</p>
      <Field label="Pourquoi ?">
        <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
      </Field>
    </Modal>
  )
}
