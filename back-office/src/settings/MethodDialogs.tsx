import { useState } from 'react'
import { formatAmount, formatHtg, type RoundingRule, roundCash } from '../lib/format'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type StoreMethod, useCreateMethod, useUpdateMethod } from './settings'

const saved = (onClose: () => void) => ({
  onSuccess: () => {
    toast('Moyen de paiement enregistré')
    onClose()
  },
})

export function NewMethodDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'card' | 'other'>('other')
  const create = useCreateMethod()
  return (
    <Modal
      title="Ajouter un moyen"
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={create.isPending}
      error={create.error}
      onSubmit={() => create.mutate({ name: name.trim(), kind }, saved(onClose))}
      onClose={onClose}
    >
      <div className="mt-5 flex flex-col gap-5">
        <Field label="Nom" hint="Affiché sur le bouton de la caisse et sur le reçu.">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={fieldClass} />
        </Field>
        <Field label="Type" hint="Le vendeur vérifie lui-même que le paiement est reçu.">
          <select value={kind} onChange={(e) => setKind(e.target.value === 'card' ? 'card' : 'other')} className={fieldClass}>
            <option value="other">Autre (chèque, virement…)</option>
            <option value="card">Carte</option>
          </select>
        </Field>
      </div>
    </Modal>
  )
}

const STEPS = [100, 500, 1000, 2500, 5000]
export const RULES: Record<RoundingRule, string> = { nearest: 'Au plus proche', up: 'Toujours vers le haut', down: 'Toujours vers le bas' }
const EXAMPLE = 53_880

export function MethodDialog({ method, onClose }: { method: StoreMethod; onClose: () => void }) {
  const [name, setName] = useState(method.name)
  const [step, setStep] = useState(method.roundingStepCents)
  const [rule, setRule] = useState(method.roundingRule)
  const update = useUpdateMethod(method.id)
  const cash = method.kind === 'cash'
  return (
    <Modal
      title={`Modifier ${method.name}`}
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={update.isPending}
      error={update.error}
      onSubmit={() => update.mutate({ name: name.trim(), active: method.active, roundingStepCents: step, roundingRule: rule }, saved(onClose))}
      onClose={onClose}
    >
      <div className="mt-5 flex flex-col gap-5">
        <Field label="Nom" hint="Les anciens tickets gardent l’ancien nom.">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={fieldClass} />
        </Field>
        {cash && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Arrondir à">
                <select value={step ?? ''} onChange={(e) => setStep(e.target.value ? Number(e.target.value) : null)} className={fieldClass}>
                  <option value="">Sans arrondi</option>
                  {STEPS.map((cents) => (
                    <option key={cents} value={cents}>
                      {cents / 100} HTG
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Sens">
                <select value={rule} onChange={(e) => setRule(e.target.value as RoundingRule)} disabled={step === null} className={fieldClass}>
                  {Object.entries(RULES).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="text-muted">
              Exemple : {formatAmount(EXAMPLE)} devient {formatHtg(roundCash(EXAMPLE, step, rule))}.
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
