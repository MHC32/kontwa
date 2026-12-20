import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { centsToText, formatHtg, parseDecimal, plural, taxCents } from '../lib/format'
import { toast } from '../lib/toast'
import { formatRate } from '../receipt/paper'
import { Button, linkClass } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { SERVICES, useOpenRestaurant } from './restaurant'
import { StoreChecks } from './StoreChecks'
import { type Tax, useDeleteTax, useSaveTax, useTaxes } from './settings'

export function Taxes() {
  const owner = useMe().data?.role === 'owner'
  const { data, error } = useTaxes()
  const [open, setOpen] = useState<Tax | 'new' | null>(null)
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return (
    <>
      {data.taxes.length === 0 && <p className="mb-5 text-muted">Aucune taxe : le client paie le prix affiché, et le reçu n’en parle pas.</p>}
      <ul className="mb-5">
        {data.taxes.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-5 border-border border-b py-3.5 first:pt-0">
            <p className="min-w-0">
              <strong>
                {t.name}, {formatRate(t.rate)}
              </strong>
              <span className="block text-muted">
                {t.included ? 'Comprise dans le prix' : 'Ajoutée au prix'}, sur {plural(t.itemCount, 'article')}
                {t.storeIds.length === 0 && '. Aucun magasin ne la prend'}
              </span>
            </p>
            {owner && (
              <button type="button" onClick={() => setOpen(t)} aria-label={`Modifier ${t.name}`} className={linkClass}>
                Modifier
              </button>
            )}
          </li>
        ))}
      </ul>
      {owner ? (
        <Button onClick={() => setOpen('new')}>
          <Plus className="size-5" aria-hidden="true" />
          Ajouter une taxe
        </Button>
      ) : (
        <p className="text-muted">Seul le propriétaire change les taxes.</p>
      )}
      {open && <TaxDialog tax={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}

const EXAMPLE = 10_000

function TaxDialog({ tax, onClose }: { tax: Tax | undefined; onClose: () => void }) {
  const stores = useMe().data?.stores ?? []
  const [form, setForm] = useState({
    name: tax?.name ?? '',
    rate: tax ? centsToText(tax.rate) : '',
    included: tax?.included ?? true,
    byDefault: tax?.byDefault ?? true,
    storeIds: tax?.storeIds ?? stores.map((s) => s.id),
    services: tax?.services ?? SERVICES.map((s) => s.id),
    everyItem: tax === undefined,
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const restaurant = useOpenRestaurant()
  const save = useSaveTax(tax?.id)
  const remove = useDeleteTax()
  const rate = parseDecimal(form.rate, 2) // 12,5 → 1250
  const valid = rate !== null && rate > 0 && rate <= 10_000
  const done = (message: string) => ({
    onSuccess: () => {
      toast(message)
      onClose()
    },
  })
  return (
    <Modal
      title={tax ? `Modifier ${tax.name}` : 'Ajouter une taxe'}
      confirm="Enregistrer"
      ready={valid && form.name.trim() !== '' && form.services.length > 0}
      pending={save.isPending || remove.isPending}
      error={save.error ?? remove.error}
      onClose={onClose}
      onSubmit={() => valid && save.mutate({ ...form, name: form.name.trim(), rate }, done('Taxe enregistrée'))}
    >
      <div className="mt-5 grid gap-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <Field label="Nom">
            <input maxLength={40} placeholder="TCA" value={form.name} onChange={(e) => set({ name: e.target.value })} className={fieldClass} />
          </Field>
          <Field label="Pour cent">
            <input inputMode="decimal" value={form.rate} onChange={(e) => set({ rate: e.target.value })} className={fieldClass} />
          </Field>
        </div>
        <Field
          label="Le prix affiché"
          hint={
            valid
              ? form.included
                ? `Affiché ${formatHtg(EXAMPLE)} : le client paie ${formatHtg(EXAMPLE)}, dont ${formatHtg(taxCents(EXAMPLE, rate, rate))} de taxe.`
                : `Affiché ${formatHtg(EXAMPLE)} : le client paie ${formatHtg(EXAMPLE + taxCents(EXAMPLE, rate, 0))}.`
              : undefined
          }
        >
          <select value={form.included ? 'in' : 'on'} onChange={(e) => set({ included: e.target.value === 'in' })} className={fieldClass}>
            <option value="in">comprend la taxe</option>
            <option value="on">ne la comprend pas</option>
          </select>
        </Field>
        <StoreChecks legend="Magasins qui la prennent" storeIds={form.storeIds} onChange={(storeIds) => set({ storeIds })} />
        {restaurant && (
          <fieldset className="grid gap-2.5">
            <legend className="mb-2 font-semibold">Commandes qui la paient</legend>
            {SERVICES.map((s) => (
              <Check
                key={s.id}
                label={s.label}
                checked={form.services.includes(s.id)}
                onChange={(on) => set({ services: on ? [...form.services, s.id] : form.services.filter((id) => id !== s.id) })}
              />
            ))}
          </fieldset>
        )}
        <div className="grid gap-2.5">
          <Check label="Cocher sur les nouveaux articles" checked={form.byDefault} onChange={(byDefault) => set({ byDefault })} />
          <Check label="Cocher sur tous les articles déjà créés" checked={form.everyItem} onChange={(everyItem) => set({ everyItem })} />
        </div>
        {tax && (
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(tax.id, done('Taxe retirée de la caisse'))}
            className={`${linkClass} justify-self-start text-danger`}
          >
            Retirer cette taxe
          </button>
        )}
      </div>
    </Modal>
  )
}
