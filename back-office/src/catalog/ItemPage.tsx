import { ArrowLeft } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useParams } from 'react-router'
import { centsToText, formatHtg, formatQuantity, parseDecimal } from '../lib/format'
import { Badge, fieldClass } from '../ui/fields'
import { useBack } from '../ui/useBack'
import { type Category, type Item, useArchiveItem, useCategories, useItem, useSaveItem } from './catalog'
import { StockDialog } from './StockDialog'

/** New item without an id in the address, existing one with it. */
export function ItemPage() {
  const { id } = useParams()
  const item = useItem(id)
  const categories = useCategories()
  const back = useBack('/articles')
  const error = item.error ?? categories.error

  return (
    <section>
      <button type="button" onClick={back} className="flex items-center gap-2 text-muted text-sm hover:text-text">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Retour
      </button>
      {categories.data && (id === undefined || item.data) ? (
        <ItemForm key={id ?? 'new'} item={item.data} categories={categories.data.categories} onDone={back} />
      ) : error ? (
        <p role="alert" className="mt-6 rounded-xl bg-danger-soft p-4 text-danger">
          {error.message}
        </p>
      ) : (
        <p role="status" className="mt-6 text-muted">
          Chargement de l’article…
        </p>
      )}
    </section>
  )
}

// The browser checks these before sending, and says what is wrong next to the field.
const AMOUNT = { inputMode: 'decimal', pattern: '\\s*(\\d\\s*){1,6}([.,]\\d{1,2})?\\s*', title: 'Un montant, par exemple 750 ou 750,50' } as const
const UNITS = { inputMode: 'numeric', pattern: '\\s*(\\d\\s*){1,6}', title: 'Un nombre entier' } as const
const KILOS = { inputMode: 'decimal', pattern: '\\s*(\\d\\s*){1,6}([.,]\\d{1,3})?\\s*', title: 'Un poids en kg, par exemple 2,5' } as const

const toQuantity = (text: string) => {
  const thousandths = parseDecimal(text, 3)
  return thousandths === null ? null : thousandths / 1000
}

function ItemForm({ item, categories, onDone }: { item: Item | undefined; categories: Category[]; onDone: () => void }) {
  const [form, setForm] = useState({
    name: item?.name ?? '',
    categoryId: String(item?.categoryId ?? ''),
    priceAtTill: item !== undefined && item.priceCents === null,
    price: centsToText(item?.priceCents ?? null),
    cost: centsToText(item?.costCents ?? null),
    soldBy: item?.soldBy ?? 'unit',
    sku: item?.sku ?? '',
    barcode: item?.barcode ?? '',
    trackStock: item?.trackStock ?? true,
    lowStockAt: item?.lowStockAt == null ? '' : String(item.lowStockAt).replace('.', ','),
    stock: '0',
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const [adjusting, setAdjusting] = useState(false)
  const save = useSaveItem(item?.id)

  const priceCents = form.priceAtTill ? null : parseDecimal(form.price, 2)
  const costCents = parseDecimal(form.cost, 2)
  const weight = form.soldBy === 'weight'
  const quantityInput = weight ? KILOS : UNITS

  const submit = () =>
    save.mutate(
      {
        name: form.name.trim(),
        categoryId: form.categoryId ? Number(form.categoryId) : null,
        priceCents,
        costCents,
        soldBy: form.soldBy,
        sku: form.sku.trim() || null,
        barcode: form.barcode.trim() || null,
        trackStock: form.trackStock,
        lowStockAt: form.trackStock ? toQuantity(form.lowStockAt) : null,
        ...(item ? {} : { stock: form.trackStock ? (toQuantity(form.stock) ?? 0) : 0 }),
      },
      { onSuccess: onDone },
    )

  return (
    <>
      <header className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <h1 className="flex flex-wrap items-center gap-3 font-semibold text-2xl">
          {item ? item.name : 'Nouvel article'}
          {item?.archived && <Badge tone="muted">Archivé</Badge>}
          {item?.low && <Badge tone="warning">Stock bas</Badge>}
        </h1>
        {item && <ArchiveButton item={item} />}
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!save.isPending) submit()
        }}
        className="mt-8 grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-2"
      >
        <Card title="Article">
          <Field label="Nom">
            <input required maxLength={80} value={form.name} onChange={(e) => set({ name: e.target.value })} className={fieldClass} />
          </Field>
          <Field label="Catégorie">
            <select value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={fieldClass}>
              <option value="">Sans catégorie</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendu" hint={item?.sold ? 'Article déjà vendu : ce choix ne change plus.' : undefined}>
            <select
              value={form.soldBy}
              onChange={(e) => set({ soldBy: e.target.value === 'weight' ? 'weight' : 'unit' })}
              disabled={item?.sold}
              className={fieldClass}
            >
              <option value="unit">À l’unité</option>
              <option value="weight">Au poids (kg)</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Référence">
              <input maxLength={40} value={form.sku} onChange={(e) => set({ sku: e.target.value })} className={fieldClass} />
            </Field>
            <Field label="Code-barres">
              <input maxLength={40} value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} className={fieldClass} />
            </Field>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card title="Prix">
            <Check label="Prix saisi à la caisse (recharge, service…)" checked={form.priceAtTill} onChange={(priceAtTill) => set({ priceAtTill })} />
            <div className="grid grid-cols-2 gap-4">
              {!form.priceAtTill && (
                <Field label={`Prix de vente (HTG${weight ? ' / kg' : ''})`}>
                  <input
                    {...AMOUNT}
                    pattern={`(?=.*[1-9])${AMOUNT.pattern}`}
                    required
                    value={form.price}
                    onChange={(e) => set({ price: e.target.value })}
                    className={fieldClass}
                  />
                </Field>
              )}
              <Field label={`Coût d’achat (HTG${weight ? ' / kg' : ''})`}>
                <input {...AMOUNT} value={form.cost} onChange={(e) => set({ cost: e.target.value })} className={fieldClass} />
              </Field>
            </div>
            {priceCents !== null && priceCents > 0 && costCents !== null && (
              <p className={`text-sm ${priceCents < costCents ? 'text-danger' : 'text-muted'}`}>
                {priceCents < costCents ? 'Vendu à perte : ' : 'Marge : '}
                {formatHtg(priceCents - costCents)} ({Math.round(((priceCents - costCents) / priceCents) * 100)} %)
              </p>
            )}
            <p className="text-muted text-xs">Le coût n’est jamais visible à la caisse.</p>
          </Card>

          <Card title="Stock">
            <Check label="Suivre le stock" checked={form.trackStock} onChange={(trackStock) => set({ trackStock })} />
            {form.trackStock && (
              <div className="grid grid-cols-2 gap-4">
                {item ? (
                  <div className="text-sm">
                    <p className="font-medium">En stock</p>
                    <p className="mt-2 font-semibold text-xl">
                      {formatQuantity(item.stock)}
                      {item.soldBy === 'weight' && ' kg'}
                    </p>
                    {item.trackStock && (
                      <button type="button" onClick={() => setAdjusting(true)} className="mt-1 font-medium text-primary hover:underline">
                        Ajuster le stock
                      </button>
                    )}
                  </div>
                ) : (
                  <Field label={`Stock de départ${weight ? ' (kg)' : ''}`}>
                    <input {...quantityInput} required value={form.stock} onChange={(e) => set({ stock: e.target.value })} className={fieldClass} />
                  </Field>
                )}
                <Field label={`Alerte à partir de${weight ? ' (kg)' : ''}`} hint="Vide : alerte à zéro.">
                  <input {...quantityInput} value={form.lowStockAt} onChange={(e) => set({ lowStockAt: e.target.value })} className={fieldClass} />
                </Field>
              </div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-2">
          {save.isError && (
            <p role="alert" className="mb-4 rounded-lg bg-danger-soft p-3 text-danger text-sm">
              {save.error.message}
            </p>
          )}
          <button
            type="submit"
            disabled={save.isPending}
            className="rounded-lg bg-primary px-6 py-3 font-medium text-sm text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {save.isPending ? 'Envoi…' : item ? 'Enregistrer' : 'Créer l’article'}
          </button>
        </div>
      </form>

      {item && adjusting && <StockDialog item={item} onClose={() => setAdjusting(false)} />}
    </>
  )
}

/** No confirmation: one more click puts the item back. */
function ArchiveButton({ item }: { item: Item }) {
  const archive = useArchiveItem(item.id)
  return (
    <div className="text-right">
      <button
        type="button"
        onClick={() => archive.mutate(!item.archived)}
        disabled={archive.isPending}
        className="rounded-lg border border-border px-5 py-2.5 font-medium text-sm hover:border-primary disabled:opacity-50"
      >
        {item.archived ? 'Remettre en vente' : 'Archiver'}
      </button>
      {archive.isError && (
        <p role="alert" className="mt-2 text-danger text-sm">
          {archive.error.message}
        </p>
      )}
    </div>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border p-6">
      <legend className="sr-only">{title}</legend>
      <p className="font-semibold text-lg" aria-hidden="true">
        {title}
      </p>
      {children}
    </fieldset>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <div className="text-sm">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is in the children */}
      <label className="block font-medium">
        {label}
        <span className="mt-2 block font-normal">{children}</span>
      </label>
      {hint && <p className="mt-1.5 text-muted text-xs">{hint}</p>}
    </div>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-primary" />
      {label}
    </label>
  )
}
