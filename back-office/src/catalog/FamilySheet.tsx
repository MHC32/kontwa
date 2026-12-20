import { X } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { formatHtg, formatQuantity, parseDecimal, plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Badge, Check, Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet, SheetForm } from '../ui/Sheet'
import { AddVariant } from './AddVariant'
import { type Category, type Family, useArchiveFamily, useCategories, useCreateFamily, useFamily, useSaveFamily } from './catalog'
import { AMOUNT, KILOS, toQuantity, UNITS } from './inputs'
import { combinations, splitValues } from './variants'

const MAX_VARIANTS = 200 // like the API
const MAX_OPTIONS = 3

/** An item sold in several sizes or colours. No `id` to create one. */
export function FamilySheet({ id, onClose }: { id: number | undefined; onClose: () => void }) {
  const family = useFamily(id)
  const categories = useCategories()
  const error = family.error ?? categories.error
  if (categories.data && id === undefined) return <NewFamily categories={categories.data.categories} onClose={onClose} />
  if (categories.data && family.data) return <EditFamily family={family.data} categories={categories.data.categories} onClose={onClose} />
  return (
    <Sheet title="Article avec variantes" onClose={onClose}>
      <div className="p-7">{error ? <Alert>{error.message}</Alert> : <Loading>Chargement de l’article…</Loading>}</div>
    </Sheet>
  )
}

type Shared = { name: string; categoryId: string; soldBy: 'unit' | 'weight'; trackStock: boolean }
const toFields = (shared: Shared) => ({ ...shared, name: shared.name.trim(), categoryId: shared.categoryId ? Number(shared.categoryId) : null })

type SharedFieldsProps = { value: Shared; categories: Category[]; sold?: boolean; onChange: (change: Partial<Shared>) => void }

function SharedFields({ value, categories, sold, onChange }: SharedFieldsProps) {
  return (
    <>
      <Field label="Nom">
        <input required maxLength={80} value={value.name} onChange={(e) => onChange({ name: e.target.value })} className={fieldClass} />
      </Field>
      <div className="grid grid-cols-2 gap-5">
        <Field label="Catégorie">
          <select value={value.categoryId} onChange={(e) => onChange({ categoryId: e.target.value })} className={fieldClass}>
            <option value="">Sans catégorie</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Vendu" hint={sold ? 'Déjà vendu : ce choix ne change plus.' : undefined}>
          <select
            value={value.soldBy}
            disabled={sold}
            onChange={(e) => onChange({ soldBy: e.target.value === 'weight' ? 'weight' : 'unit' })}
            className={fieldClass}
          >
            <option value="unit">À l’unité</option>
            <option value="weight">Au poids (kg)</option>
          </select>
        </Field>
      </div>
      <Check label="Suivre le stock" checked={value.trackStock} onChange={(trackStock) => onChange({ trackStock })} />
    </>
  )
}

type Draft = { price?: string; stock?: string; barcode?: string; left?: boolean } // left: this combination does not exist
let nextOption = 1

function NewFamily({ categories, onClose }: { categories: Category[]; onClose: () => void }) {
  const [shared, setShared] = useState<Shared>({ name: '', categoryId: '', soldBy: 'unit', trackStock: true })
  const [price, setPrice] = useState('')
  const [cost, setCost] = useState('')
  const [options, setOptions] = useState([{ key: 0, name: 'Taille', values: '' }])
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const create = useCreateFamily()
  const navigate = useNavigate()
  const { search } = useLocation()

  const all = combinations(options.map((o) => splitValues(o.values)))
  const rows = all.length > MAX_VARIANTS ? [] : all.map((values) => ({ values, id: JSON.stringify(values), ...drafts[JSON.stringify(values)] }))
  const kept = rows.filter((r) => !r.left)
  const setDraft = (id: string, change: Draft) => setDrafts({ ...drafts, [id]: { ...drafts[id], ...change } })
  const setOption = (key: number, change: object) => setOptions(options.map((o) => (o.key === key ? { ...o, ...change } : o)))
  const quantityInput = shared.soldBy === 'weight' ? KILOS : UNITS

  const submit = () => {
    if (!kept.length || create.isPending) return
    create.mutate(
      {
        ...toFields(shared),
        options: options.map((o) => o.name.trim()),
        variants: kept.map((r) => ({
          optionValues: r.values,
          priceCents: parseDecimal(r.price || price, 2),
          costCents: parseDecimal(cost, 2),
          sku: null,
          barcode: r.barcode?.trim() || null,
          lowStockAt: null,
          stock: shared.trackStock ? (toQuantity(r.stock ?? '') ?? 0) : 0,
        })),
      },
      {
        onSuccess: ({ id }) => {
          toast(`${plural(kept.length, 'variante')} en vente`)
          navigate({ pathname: `/articles/famille-${id}`, search }, { replace: true })
        },
      },
    )
  }

  return (
    <Sheet title="Nouvel article avec variantes" onClose={onClose}>
      <SheetForm
        onSubmit={submit}
        footer={
          <Button type="submit" variant="main" pending={create.isPending} disabled={!kept.length} className="flex-1">
            {kept.length ? `Créer ${plural(kept.length, 'variante')}` : 'Créer les variantes'}
          </Button>
        }
      >
        {create.error && <Alert>{create.error.message}</Alert>}
        <SharedFields value={shared} categories={categories} onChange={(change) => setShared({ ...shared, ...change })} />
        <div className="grid grid-cols-2 gap-5">
          <Field label="Prix de vente (HTG)" hint="Pour toutes, sauf indication plus bas.">
            <input
              {...AMOUNT}
              pattern={`(?=.*[1-9])${AMOUNT.pattern}`}
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field label="Coût d’achat (HTG)">
            <input {...AMOUNT} value={cost} onChange={(e) => setCost(e.target.value)} className={fieldClass} />
          </Field>
        </div>

        <hr className="border-border" />
        <section className="grid gap-4">
          <h3 className="font-semibold">Ce qui change d’une variante à l’autre</h3>
          {options.map((o, i) => (
            <div key={o.key} className="grid grid-cols-[8rem_minmax(0,1fr)_auto] items-end gap-3">
              <Field label={`Option ${i + 1}`}>
                <input required maxLength={30} value={o.name} onChange={(e) => setOption(o.key, { name: e.target.value })} className={fieldClass} />
              </Field>
              <Field label={`Valeurs de l’option ${i + 1}`}>
                <input
                  required
                  placeholder={i === 0 ? 'S, M, L' : 'Rouge, Bleu'}
                  value={o.values}
                  onChange={(e) => setOption(o.key, { values: e.target.value })}
                  className={fieldClass}
                />
              </Field>
              {options.length > 1 && (
                <button
                  type="button"
                  aria-label={`Retirer l’option ${i + 1}`}
                  onClick={() => setOptions(options.filter((x) => x.key !== o.key))}
                  className="grid size-12 place-items-center rounded-[10px] hover:bg-bg"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          <p className="text-muted text-sm">Séparez les valeurs par une virgule.</p>
          {options.length < MAX_OPTIONS && (
            <Button onClick={() => setOptions([...options, { key: nextOption++, name: usualOption(options.length), values: '' }])} className="w-fit">
              Ajouter une option
            </Button>
          )}
        </section>

        {all.length > MAX_VARIANTS && <Alert>{`${all.length} variantes, c’est trop : ${MAX_VARIANTS} au plus.`}</Alert>}
        {rows.length > 0 && (
          <section>
            <h3 className="font-semibold">{plural(kept.length, 'variante')}</h3>
            <ul className="mt-1">
              {rows.map((r) => {
                const name = r.values.join(', ')
                return (
                  <li key={r.id} className="border-border border-b py-4 last:border-0">
                    <p className="flex items-center justify-between gap-3">
                      <strong className={r.left ? 'text-muted line-through' : ''}>{name}</strong>
                      <button
                        type="button"
                        aria-label={`${r.left ? 'Remettre' : 'Retirer'} ${name}`}
                        onClick={() => setDraft(r.id, { left: !r.left })}
                        className={linkClass}
                      >
                        {r.left ? 'Remettre' : 'Retirer'}
                      </button>
                    </p>
                    {!r.left && (
                      <div className="mt-2 grid grid-cols-3 gap-2.5">
                        <input
                          {...AMOUNT}
                          pattern={`(?=.*[1-9])${AMOUNT.pattern}`}
                          aria-label={`Prix de ${name}`}
                          placeholder={price || 'Prix'}
                          value={r.price ?? ''}
                          onChange={(e) => setDraft(r.id, { price: e.target.value })}
                          className={`${fieldClass} px-2.5!`}
                        />
                        {shared.trackStock && (
                          <input
                            {...quantityInput}
                            aria-label={`Stock de ${name}`}
                            placeholder="Stock : 0"
                            value={r.stock ?? ''}
                            onChange={(e) => setDraft(r.id, { stock: e.target.value })}
                            className={`${fieldClass} px-2.5!`}
                          />
                        )}
                        <input
                          maxLength={40}
                          aria-label={`Code-barres de ${name}`}
                          placeholder="Code-barres"
                          value={r.barcode ?? ''}
                          onChange={(e) => setDraft(r.id, { barcode: e.target.value })}
                          className={`${fieldClass} px-2.5!`}
                        />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </SheetForm>
    </Sheet>
  )
}

const usualOption = (position: number) => ['Taille', 'Couleur', 'Matière'][position] ?? ''

function EditFamily({ family, categories, onClose }: { family: Family; categories: Category[]; onClose: () => void }) {
  const [shared, setShared] = useState<Shared>({
    name: family.name,
    categoryId: String(family.categoryId ?? ''),
    soldBy: family.soldBy,
    trackStock: family.trackStock,
  })
  const [options, setOptions] = useState(family.options)
  const [adding, setAdding] = useState(false)
  const save = useSaveFamily(family.id)
  const archive = useArchiveFamily(family.id)
  const { search } = useLocation()
  const archived = family.variants.every((v) => v.archived)
  const error = save.error ?? archive.error
  const done = (message: string) => {
    toast(message)
    onClose()
  }
  return (
    <Sheet title={family.name} onClose={onClose}>
      <SheetForm
        onSubmit={() =>
          !save.isPending &&
          save.mutate({ ...toFields(shared), options: options.map((o) => o.trim()) }, { onSuccess: () => done('Variantes enregistrées') })
        }
        footer={
          <>
            <Button type="submit" variant="main" pending={save.isPending} className="flex-1">
              Enregistrer
            </Button>
            <Button
              disabled={archive.isPending}
              onClick={() => archive.mutate(!archived, { onSuccess: () => done(archived ? 'Article remis en vente' : 'Article archivé') })}
            >
              {archived ? 'Tout remettre en vente' : 'Tout archiver'}
            </Button>
          </>
        }
      >
        {error && <Alert>{error.message}</Alert>}
        <section>
          <div className="flex items-center justify-between gap-4">
            <h3 className="font-semibold">{plural(family.variants.length, 'variante')}</h3>
            <Button onClick={() => setAdding(true)}>Ajouter une variante</Button>
          </div>
          <ul className="mt-2 tabular-nums">
            {family.variants.map((v) => (
              <li key={v.id} className="flex items-center gap-4 border-border border-b py-3 last:border-0">
                <Link to={{ pathname: `/articles/${v.id}`, search }} className={`${linkClass} min-w-0 flex-1`}>
                  {v.optionValues.join(', ')}
                </Link>
                {v.archived ? <Badge tone="muted">Archivée</Badge> : family.trackStock && <span>{formatQuantity(v.stock)} en stock</span>}
                <strong>{v.priceCents === null ? 'À la caisse' : formatHtg(v.priceCents)}</strong>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-muted text-sm">Le prix, la photo et le stock se changent dans chaque variante.</p>
        </section>
        <hr className="border-border" />
        <SharedFields value={shared} categories={categories} sold={family.sold} onChange={(change) => setShared({ ...shared, ...change })} />
        <div className="grid grid-cols-3 gap-5">
          {options.map((name, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the number of options never changes here, and their order is their identity
            <Field key={i} label={`Option ${i + 1}`}>
              <input
                required
                maxLength={30}
                value={name}
                onChange={(e) => setOptions(options.map((o, at) => (at === i ? e.target.value : o)))}
                className={fieldClass}
              />
            </Field>
          ))}
        </div>
      </SheetForm>
      {adding && <AddVariant family={family} onClose={() => setAdding(false)} />}
    </Sheet>
  )
}
