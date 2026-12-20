import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { centsToText, formatHtg, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Check, Field, fieldClass, Switch } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { StoreChecks } from './StoreChecks'
import { type Discount, useDeleteDiscount, useDiscounts, useSaveDiscount, useSaveShiftRule, useShiftRule } from './settings'

/** 1250 → "12,5 %"; an amount in HTG otherwise. */
export const discountValue = (d: Pick<Discount, 'kind' | 'value'>) =>
  d.kind === 'percent' ? `${(d.value / 100).toLocaleString('fr-HT')} %` : formatHtg(d.value)

export function Discounts() {
  const { data, error } = useDiscounts()
  const [open, setOpen] = useState<Discount | 'new' | null>(null)
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return (
    <>
      {data.discounts.length === 0 && <p className="mb-5 text-muted">Aucune remise : la caisse vend toujours au prix affiché.</p>}
      <ul className="mb-5">
        {data.discounts.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-5 border-border border-b py-3.5 first:pt-0">
            <p className="min-w-0">
              <strong>{d.name}</strong>
              <span className="block text-muted">
                {discountValue(d)}
                {d.restricted && ', responsables seulement'}
                {d.storeIds.length === 0 && '. Aucun magasin ne la donne'}
              </span>
            </p>
            <button type="button" onClick={() => setOpen(d)} aria-label={`Modifier ${d.name}`} className={linkClass}>
              Modifier
            </button>
          </li>
        ))}
      </ul>
      <Button onClick={() => setOpen('new')}>
        <Plus className="size-5" aria-hidden="true" />
        Ajouter une remise
      </Button>
      {open && <DiscountDialog discount={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function DiscountDialog({ discount, onClose }: { discount: Discount | undefined; onClose: () => void }) {
  const [name, setName] = useState(discount?.name ?? '')
  const [kind, setKind] = useState(discount?.kind ?? 'percent')
  const [text, setText] = useState(discount ? centsToText(discount.value) : '')
  const [restricted, setRestricted] = useState(discount?.restricted ?? false)
  const stores = useMe().data?.stores ?? []
  const [storeIds, setStoreIds] = useState(discount?.storeIds ?? stores.map((s) => s.id))
  const save = useSaveDiscount(discount?.id)
  const remove = useDeleteDiscount()
  const value = parseDecimal(text, 2) // a percent has two decimals too: 12,5 → 1250
  const valid = !!value && (kind === 'amount' || value < 10_000)
  const done = (message: string) => ({
    onSuccess: () => {
      toast(message)
      onClose()
    },
  })
  return (
    <Modal
      title={discount ? `Modifier ${discount.name}` : 'Ajouter une remise'}
      confirm="Enregistrer"
      ready={valid && name.trim() !== ''}
      pending={save.isPending || remove.isPending}
      error={save.error ?? remove.error}
      onClose={onClose}
      onSubmit={() => value && save.mutate({ name: name.trim(), kind, value, restricted, storeIds }, done('Remise enregistrée'))}
    >
      <div className="mt-5 grid gap-5">
        <Field label="Nom" hint="Le client le lit sur son reçu.">
          <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type">
            <select value={kind} onChange={(e) => setKind(e.target.value === 'amount' ? 'amount' : 'percent')} className={fieldClass}>
              <option value="percent">Pourcentage</option>
              <option value="amount">Montant fixe</option>
            </select>
          </Field>
          <Field label={kind === 'percent' ? 'Pour cent' : 'Montant (HTG)'}>
            <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
          </Field>
        </div>
        <StoreChecks legend="Magasins qui la donnent" storeIds={storeIds} onChange={setStoreIds} />
        <Check label="Réservée aux responsables" checked={restricted} onChange={setRestricted} />
        {discount && (
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(discount.id, done('Remise retirée de la caisse'))}
            className={`${linkClass} justify-self-start text-danger`}
          >
            Retirer cette remise
          </button>
        )}
      </div>
    </Modal>
  )
}

export function ShiftRule() {
  const rule = useShiftRule()
  const save = useSaveShiftRule()
  const error = rule.error ?? save.error
  return (
    <>
      {error && <Alert className="mb-4">{error.message}</Alert>}
      {rule.data && (
        <div className="flex items-center justify-between gap-5">
          <p>
            <strong>Ouvrir la caisse avant de vendre</strong>
            <span className="block text-muted">
              {rule.data.required ? 'Aucune vente sans fond de caisse compté.' : 'Chacun peut vendre sans ouvrir de caisse.'}
            </span>
          </p>
          <Switch
            label="Ouvrir la caisse avant de vendre"
            checked={save.isPending ? save.variables : rule.data.required}
            disabled={save.isPending}
            onChange={(required) => save.mutate(required, { onSuccess: () => toast(required ? 'Caisse obligatoire' : 'Caisse facultative') })}
          />
        </div>
      )}
    </>
  )
}
