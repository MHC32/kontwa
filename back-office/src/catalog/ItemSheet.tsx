import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useMe } from '../auth/session'
import { centsToText, formatAmount, formatQuantity, parseDecimal } from '../lib/format'
import { useImageDraft } from '../lib/image'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { ImagePicker } from '../ui/ImagePicker'
import { Alert, Loading } from '../ui/messages'
import { ProductPhoto } from '../ui/pictures'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type Category, type Item, type ItemInStore, useAdjustStock, useArchiveItem, useCategories, useItem, useSaveItem } from './catalog'
import { AMOUNT, KILOS, toQuantity, UNITS } from './inputs'
import { PriceTag } from './PriceTag'
import { StartFamily } from './StartFamily'
import { ShelfDialog, StoreShelves } from './StoreShelves'

/** `id` is "nouveau" to create one. */
export function ItemSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const creating = id === 'nouveau'
  const item = useItem(creating ? undefined : id)
  const categories = useCategories()
  if (categories.data && (creating || item.data)) return <ItemForm item={item.data} categories={categories.data.categories} onClose={onClose} />
  const error = item.error ?? categories.error
  return (
    <Sheet title="Article" onClose={onClose}>
      <div className="p-7">{error ? <Alert>{error.message}</Alert> : <Loading>Chargement de l’article…</Loading>}</div>
    </Sheet>
  )
}

function ItemForm({ item, categories, onClose }: { item: Item | undefined; categories: Category[]; onClose: () => void }) {
  const [form, setForm] = useState({
    name: item?.name ?? '',
    categoryId: String(item?.categoryId ?? ''),
    priceAtTill: item !== undefined && item.basePriceCents === null,
    price: centsToText(item?.basePriceCents ?? null),
    cost: centsToText(item?.costCents ?? null),
    soldBy: item?.soldBy ?? 'unit',
    sku: item?.sku ?? '',
    barcode: item?.barcode ?? '',
    trackStock: item?.trackStock ?? true,
    lowStockAt: item?.lowStockAt == null ? '' : String(item.lowStockAt).replace('.', ','),
    stock: '0',
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const photo = useImageDraft(item?.photoId ?? null)
  const save = useSaveItem(item?.id)
  const archive = useArchiveItem(item?.id ?? 0)

  const [shelf, setShelf] = useState<ItemInStore | null>(null)
  const [splitting, setSplitting] = useState(false)
  const { search } = useLocation()
  const isVersion = item?.familyId != null // its name, its shelf, its unit and its tracking are the family's
  const openStoreId = useMe().data?.store.id
  const several = item !== undefined && item.stores.length > 1
  const ownPrice = item?.stores.find((s) => s.storeId === openStoreId)?.priceCents ?? null

  const priceCents = form.priceAtTill ? null : parseDecimal(form.price, 2)
  const costCents = parseDecimal(form.cost, 2)
  const lowStockAt = form.trackStock ? toQuantity(form.lowStockAt) : null
  const stock = item ? item.stock : (toQuantity(form.stock) ?? 0)
  const weight = form.soldBy === 'weight'
  const quantityInput = weight ? KILOS : UNITS
  const gain = priceCents && costCents !== null ? priceCents - costCents : null

  const done = (message: string) => {
    toast(message)
    onClose()
  }
  const submit = () =>
    !save.isPending &&
    save.mutate(
      {
        fields: {
          name: form.name.trim(),
          categoryId: form.categoryId ? Number(form.categoryId) : null,
          priceCents,
          costCents,
          soldBy: form.soldBy,
          sku: form.sku.trim() || null,
          barcode: form.barcode.trim() || null,
          trackStock: form.trackStock,
          lowStockAt,
        },
        stock: form.trackStock ? stock : 0,
        photo: photo.change,
      },
      { onSuccess: () => done(item ? 'Article enregistré' : 'Article créé') },
    )

  // The label as it will stand on the shelf, while typing.
  const tag = {
    name: form.name,
    photo: photo.src,
    priceCents: ownPrice ?? (form.priceAtTill ? null : (priceCents ?? 0)),
    soldBy: form.soldBy,
    trackStock: form.trackStock,
    stock,
    lowStockAt,
    low: form.trackStock && !item?.archived && stock <= (lowStockAt ?? 0),
  }

  return (
    <Sheet
      title={item ? 'Modifier l’article' : 'Nouvel article'}
      onClose={onClose}
      top={
        <div aria-hidden="true" className="mt-4 w-[230px]">
          <PriceTag tag={tag} className="h-[250px] rounded-lg" />
        </div>
      }
    >
      <SheetForm
        onSubmit={submit}
        footer={
          <>
            <Button type="submit" variant="main" pending={save.isPending} className="flex-1">
              {item ? 'Enregistrer' : 'Créer l’article'}
            </Button>
            {item && (
              // No confirmation: one more click puts the item back.
              <Button
                disabled={archive.isPending}
                onClick={() =>
                  archive.mutate(!item.archived, { onSuccess: () => done(item.archived ? 'Article remis en vente' : 'Article archivé') })
                }
              >
                {item.archived ? 'Remettre en vente' : 'Archiver'}
              </Button>
            )}
          </>
        }
      >
        {(save.error ?? archive.error) && <Alert>{(save.error ?? archive.error)?.message}</Alert>}
        {isVersion ? (
          <p className="rounded-[10px] bg-bg p-4">
            Une variante de <strong>{item.familyName}</strong>. Le nom, la catégorie et le suivi du stock se changent pour toutes à la fois.{' '}
            <Link to={{ pathname: `/articles/famille-${item.familyId}`, search }} className={linkClass}>
              Voir toutes les variantes
            </Link>
          </p>
        ) : item ? (
          <Button onClick={() => setSplitting(true)} className="w-fit">
            Ajouter des variantes
          </Button>
        ) : (
          <p className="text-muted">
            Plusieurs tailles ou couleurs ?{' '}
            <Link to={{ pathname: '/articles/variantes', search }} className={linkClass}>
              Créer un article avec variantes
            </Link>
          </p>
        )}
        <ImagePicker
          picture={<ProductPhoto src={photo.src} size="big" />}
          chosen={photo.src !== null}
          label={photo.src ? 'Changer la photo' : 'Ajouter une photo'}
          remove="Retirer"
          without="Sans photo, un carton la remplace."
          onChange={photo.setChange}
        />
        <Field label="Nom">
          <input
            required
            maxLength={80}
            disabled={isVersion}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            className={fieldClass}
          />
        </Field>
        <div className="grid grid-cols-2 gap-5">
          <Field label="Catégorie">
            <select value={form.categoryId} disabled={isVersion} onChange={(e) => set({ categoryId: e.target.value })} className={fieldClass}>
              <option value="">Sans catégorie</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vendu" hint={item?.sold && !isVersion ? 'Déjà vendu : ce choix ne change plus.' : undefined}>
            <select
              value={form.soldBy}
              onChange={(e) => set({ soldBy: e.target.value === 'weight' ? 'weight' : 'unit' })}
              disabled={item?.sold || isVersion}
              className={fieldClass}
            >
              <option value="unit">À l’unité</option>
              <option value="weight">Au poids (kg)</option>
            </select>
          </Field>
          {!form.priceAtTill && (
            <Field label="Prix de vente (HTG)" hint={several ? 'Commun à vos magasins.' : undefined}>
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
          <Field label="Coût d’achat (HTG)">
            <input {...AMOUNT} value={form.cost} onChange={(e) => set({ cost: e.target.value })} className={fieldClass} />
          </Field>
        </div>
        {gain !== null && priceCents && (
          <p className={gain < 0 ? 'font-semibold text-danger' : 'text-muted'}>
            {gain < 0 ? 'Vendu à perte' : 'Vous gagnez'} {formatAmount(Math.abs(gain))} HTG par {weight ? 'kg' : 'article'} (
            {Math.round((gain / priceCents) * 100)} %)
          </p>
        )}
        <Check label="Prix saisi à la caisse (recharge, service)" checked={form.priceAtTill} onChange={(priceAtTill) => set({ priceAtTill })} />

        <hr className="border-border" />
        {!isVersion && <Check label="Suivre le stock" checked={form.trackStock} onChange={(trackStock) => set({ trackStock })} />}
        {form.trackStock && (
          <>
            {item?.trackStock && <StockMove item={item} />}
            {!item && (
              <Field label={`Stock de départ${weight ? ' (kg)' : ''}`}>
                <input {...quantityInput} required value={form.stock} onChange={(e) => set({ stock: e.target.value })} className={fieldClass} />
              </Field>
            )}
            <Field label={`M’alerter à partir de${weight ? ' (kg)' : ''}`}>
              <input {...quantityInput} value={form.lowStockAt} onChange={(e) => set({ lowStockAt: e.target.value })} className={fieldClass} />
            </Field>
          </>
        )}

        {several && (
          <>
            <hr className="border-border" />
            <StoreShelves item={item} onEdit={setShelf} />
          </>
        )}

        <hr className="border-border" />
        <div className="grid grid-cols-2 gap-5">
          <Field label="Référence">
            <input maxLength={40} value={form.sku} onChange={(e) => set({ sku: e.target.value })} className={fieldClass} />
          </Field>
          <Field label="Code-barres">
            <input maxLength={40} value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} className={fieldClass} />
          </Field>
        </div>
      </SheetForm>

      {/* Outside the form: saving one shop must not also save the sheet behind it. */}
      {item && splitting && <StartFamily item={item} onClose={() => setSplitting(false)} />}
      {item && shelf && (
        <ShelfDialog
          item={item}
          shelf={shelf}
          onClose={() => setShelf(null)}
          onSaved={(saved) => {
            setShelf(null)
            // The alert of the open shop is also a field of this form: both must say the same.
            if (saved.storeId === openStoreId) set({ lowStockAt: saved.lowStockAt === null ? '' : String(saved.lowStockAt).replace('.', ',') })
          }}
        />
      )}
    </Sheet>
  )
}

const REASONS = { receipt: 'Livraison', loss: 'Perte', breakage: 'Casse', count: 'Comptage' }

/** Saved at once, apart from the form. Sends the movement, not the result: the till may sell while this sheet is open. */
function StockMove({ item }: { item: Item }) {
  const [reason, setReason] = useState<keyof typeof REASONS>('receipt')
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const once = useSendOnce()
  const adjust = useAdjustStock(item.id)

  const weight = item.soldBy === 'weight'
  const thousandths = parseDecimal(text, weight ? 3 : 0)
  const quantity = thousandths === null ? null : weight ? thousandths / 1000 : thousandths
  const ready = quantity !== null && quantity <= 999_999 && (reason === 'count' || quantity > 0)
  const apply = () => {
    if (!ready || adjust.isPending) return
    const move = { reason, quantity, ...(note.trim() && { note: note.trim() }) }
    adjust.mutate(
      { ...move, clientId: once.idFor(move) },
      {
        onSuccess: () => {
          setText('')
          setNote('')
          once.renew() // the same delivery entered again is a second one
          toast('Stock mis à jour')
        },
      },
    )
  }
  return (
    <div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2.5 sm:grid-cols-[auto_minmax(0,1fr)_6.5rem_auto]">
        <p className="min-w-17 font-semibold">
          En stock
          <output className="block font-display font-extrabold text-[1.6rem] leading-tight tabular-nums">
            {formatQuantity(item.stock)}
            {weight && ' kg'}
          </output>
        </p>
        <select
          aria-label="Raison"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value as keyof typeof REASONS)
          }}
          className={`${fieldClass} px-2.5!`}
        >
          {Object.entries(REASONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          aria-label={`Quantité${weight ? ' (kg)' : ''}`}
          placeholder="Quantité"
          inputMode={weight ? 'decimal' : 'numeric'}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault() // Enter applies the movement, it does not save the whole form
            apply()
          }}
          className={`${fieldClass} px-2.5!`}
        />
        <Button onClick={apply} disabled={!ready} pending={adjust.isPending}>
          Appliquer
        </Button>
      </div>
      {(reason === 'loss' || reason === 'breakage') && (
        <input
          aria-label="Ce qui s’est passé"
          placeholder="Ce qui s’est passé (facultatif)"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          className={`${fieldClass} mt-2.5`}
        />
      )}
      <Link to={`/stock?productId=${item.id}`} className={`${linkClass} mt-3 inline-block`}>
        Voir les mouvements
      </Link>
      {adjust.isError && <Alert className="mt-3">{adjust.error.message}</Alert>}
    </div>
  )
}
