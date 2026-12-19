import { X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useItems } from '../catalog/catalog'
import { AMOUNT, KILOS, toQuantity, UNITS } from '../catalog/inputs'
import { centsToText, formatHtg, formatQuantity, parseDecimal } from '../lib/format'
import { imageUrl } from '../lib/image'
import { haitiDay } from '../lib/period'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass, SearchBox } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { ProductPhoto } from '../ui/pictures'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type Order, type SupplierItem, useSaveOrder, useSupplierItems, useSuppliers } from './purchases'

type Draft = { productId: number; name: string; photoId: string | null; weight: boolean; packs: string; packSize: string; packCost: string }
const asText = (quantity: number) => String(quantity).replace('.', ',')
const fromSupplier = (i: SupplierItem): Draft => ({
  productId: i.productId,
  name: i.name,
  photoId: i.photoId,
  weight: i.soldBy === 'weight',
  packs: String(i.suggestedPacks || 1),
  packSize: asText(i.packSize),
  packCost: centsToText(i.packCostCents),
})
const lineCents = (l: Draft) => (parseDecimal(l.packs, 0) ?? 0) * (parseDecimal(l.packCost, 2) ?? 0)

/** Writes an order, or goes on with a draft. Nothing moves in the shop until the goods arrive. */
export function OrderForm({ order, onClose }: { order?: Order; onClose: () => void }) {
  const navigate = useNavigate()
  const suppliers = useSuppliers().data?.suppliers.filter((s) => !s.archived)
  const [chosen, setChosen] = useState(String(order?.supplierId ?? ''))
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? '')
  const [note, setNote] = useState(order?.note ?? '')
  const [lines, setLines] = useState<Draft[]>(() =>
    (order?.items ?? []).map((i) => ({ ...fromSupplier({ ...i, stock: 0, suggestedPacks: i.packs }), packs: String(i.packs) })),
  )
  const [search, setSearch] = useState('')
  const once = useSendOnce()
  const supplierId = Number(chosen || suppliers?.[0]?.id) || 0
  const known = useSupplierItems(supplierId).data?.items
  const found = useItems(new URLSearchParams({ search, limit: '8' }).toString())
  const save = useSaveOrder(order?.id)

  const has = (productId: number) => lines.some((l) => l.productId === productId)
  const missing = known?.filter((i) => i.suggestedPacks > 0 && !has(i.productId)) ?? []
  const choices = found.data?.products.filter((p) => p.trackStock && !has(p.id)) ?? []
  const add = (added: Draft[]) => setLines([...added, ...lines])
  const edit = (productId: number, change: Partial<Draft>) => setLines(lines.map((l) => (l.productId === productId ? { ...l, ...change } : l)))
  const total = lines.reduce((sum, l) => sum + lineCents(l), 0)

  const submit = () => {
    if (save.isPending || !lines.length || !supplierId) return
    const content = {
      supplierId,
      note,
      expectedOn: expectedOn || null,
      // The browser has already refused anything these cannot read.
      items: lines.map((l) => ({
        productId: l.productId,
        packs: parseDecimal(l.packs, 0) ?? 0,
        packSize: toQuantity(l.packSize) ?? 0,
        packCostCents: parseDecimal(l.packCost, 2) ?? 0,
      })),
    }
    save.mutate(
      { ...content, clientId: once.idFor(content) },
      {
        onSuccess: ({ id }) => {
          toast('Commande enregistrée')
          if (order) onClose()
          else navigate(`/fournisseurs/commandes/${id}`)
        },
      },
    )
  }

  return (
    <Sheet title={order ? `Commande n° ${order.id}` : 'Nouvelle commande'} onClose={onClose}>
      {suppliers?.length === 0 ? (
        <p className="p-7">
          Il faut d’abord un fournisseur.{' '}
          <Link to="/fournisseurs/carnet/nouveau" className={linkClass}>
            Ajouter un fournisseur
          </Link>
        </p>
      ) : (
        <SheetForm
          onSubmit={submit}
          footer={
            <Button type="submit" variant="main" disabled={!lines.length || !supplierId} pending={save.isPending} className="flex-1">
              {lines.length ? `Enregistrer, ${formatHtg(total)}` : 'Ajoutez des articles'}
            </Button>
          }
        >
          {save.error && <Alert>{save.error.message}</Alert>}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Fournisseur">
              <select value={String(supplierId || '')} onChange={(e) => setChosen(e.target.value)} className={fieldClass}>
                {suppliers?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Livraison prévue">
              <input type="date" min={haitiDay()} value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} className={fieldClass} />
            </Field>
          </div>
          {missing.length > 0 && <Button onClick={() => add(missing.map(fromSupplier))}>Ajouter ce qui manque ({missing.length})</Button>}
          <ul>
            {lines.map((l) => (
              <LineFields
                key={l.productId}
                line={l}
                onChange={(change) => edit(l.productId, change)}
                onRemove={() => setLines(lines.filter((other) => other.productId !== l.productId))}
              />
            ))}
          </ul>
          <div>
            <SearchBox value={search} onSearch={setSearch} label="Chercher un article" placeholder="Ajouter un article" />
            <ul className="mt-2">
              {choices.map((p) => (
                <li key={p.id} className="flex items-center gap-3 border-border border-b py-2">
                  <ProductPhoto src={imageUrl(p.photoId)} size="thumb" />
                  <span className="min-w-0 flex-1">
                    {p.name}
                    <span className="block text-muted text-sm">{formatQuantity(p.stock)} en stock</span>
                  </span>
                  <Button
                    aria-label={`Ajouter ${p.name}`}
                    onClick={() => {
                      const before = known?.find((i) => i.productId === p.id)
                      add([
                        before
                          ? fromSupplier(before)
                          : {
                              productId: p.id,
                              name: p.name,
                              photoId: p.photoId,
                              weight: p.soldBy === 'weight',
                              packs: '1',
                              packSize: '1',
                              packCost: centsToText(p.costCents),
                            },
                      ])
                    }}
                  >
                    Ajouter
                  </Button>
                </li>
              ))}
            </ul>
            {found.isPending && <Loading className="mt-3">Chargement des articles…</Loading>}
          </div>
          <Field label="Note (facultatif)">
            <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
          </Field>
        </SheetForm>
      )}
    </Sheet>
  )
}

type LineFieldsProps = { line: Draft; onChange: (change: Partial<Draft>) => void; onRemove: () => void }

/** Cases, what one holds, what one costs; and underneath, what that makes on the shelf. */
function LineFields({ line: l, onChange, onRemove }: LineFieldsProps) {
  const units = (parseDecimal(l.packs, 0) ?? 0) * (toQuantity(l.packSize) ?? 0)
  const each = units ? Math.round(lineCents(l) / units) : null
  const small = `${fieldClass} mt-1 px-2.5! font-bold`
  return (
    <li className="border-border border-b py-3.5">
      <div className="flex items-center gap-3">
        <ProductPhoto src={imageUrl(l.photoId)} size="thumb" />
        <strong className="min-w-0 flex-1 font-semibold">{l.name}</strong>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Retirer ${l.name}`}
          className="grid size-11 place-items-center rounded-[10px] hover:bg-border"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-[1fr_1fr_1.3fr] gap-2.5 text-sm">
        <label>
          Cartons
          <input
            {...UNITS}
            pattern={`(?=.*[1-9])${UNITS.pattern}`}
            required
            value={l.packs}
            onChange={(e) => onChange({ packs: e.target.value })}
            aria-label={`Cartons de ${l.name}`}
            className={small}
          />
        </label>
        <label>
          {l.weight ? 'Kg par sac' : 'Par carton'}
          <input
            {...(l.weight ? KILOS : UNITS)}
            pattern={`(?=.*[1-9])${(l.weight ? KILOS : UNITS).pattern}`}
            required
            value={l.packSize}
            onChange={(e) => onChange({ packSize: e.target.value })}
            aria-label={`${l.weight ? 'Kg par sac' : 'Unités par carton'} de ${l.name}`}
            className={small}
          />
        </label>
        <label>
          Prix du carton
          <input
            {...AMOUNT}
            required
            value={l.packCost}
            onChange={(e) => onChange({ packCost: e.target.value })}
            aria-label={`Prix du carton de ${l.name}`}
            className={small}
          />
        </label>
      </div>
      {each !== null && (
        <p className="mt-2 text-muted text-sm">
          {formatQuantity(units)} {l.weight ? 'kg' : units > 1 ? 'unités' : 'unité'} en rayon, à {formatHtg(each)} {l.weight ? 'le kg' : 'l’unité'}
        </p>
      )}
    </li>
  )
}
