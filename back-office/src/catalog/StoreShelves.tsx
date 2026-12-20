import { useState } from 'react'
import { centsToText, formatAmount, formatQuantity, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { linkClass } from '../ui/Button'
import { Badge, Check, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Item, type ItemInStore, useSaveShelf } from './catalog'
import { AMOUNT, KILOS, quantityText, toQuantity, UNITS } from './inputs'

/** The same item in each shop: what is left, and what differs there. */
export function StoreShelves({ item, onEdit }: { item: Item; onEdit: (shelf: ItemInStore) => void }) {
  return (
    <section>
      <h3 className="font-semibold">Dans vos magasins</h3>
      <ul className="mt-1 tabular-nums">
        {item.stores.map((s) => (
          <li key={s.storeId} className="flex items-center gap-4 border-border border-b py-3 last:border-0">
            <p className="min-w-0 flex-1">
              <strong className="block">{s.name}</strong>
              <span className="text-muted text-sm">
                {s.priceCents === null ? 'Prix commun' : `${formatAmount(s.priceCents)} HTG ici`}
                {item.trackStock && `, ${formatQuantity(s.stock)}${item.soldBy === 'weight' ? ' kg' : ''} en stock`}
              </span>
            </p>
            {!s.available && <Badge tone="muted">Pas vendu ici</Badge>}
            <button type="button" onClick={() => onEdit(s)} aria-label={`Modifier à ${s.name}`} className={linkClass}>
              Modifier
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

type ShelfDialogProps = { item: Item; shelf: ItemInStore; onClose: () => void; onSaved: (shelf: ItemInStore) => void }

export function ShelfDialog({ item, shelf, onClose, onSaved }: ShelfDialogProps) {
  const [price, setPrice] = useState(centsToText(shelf.priceCents))
  const [low, setLow] = useState(quantityText(shelf.lowStockAt))
  const [ideal, setIdeal] = useState(quantityText(shelf.idealStock))
  const [available, setAvailable] = useState(shelf.available)
  const save = useSaveShelf(item.id, shelf.storeId)
  const priceCents = price.trim() ? parseDecimal(price, 2) : null
  const lowStockAt = low.trim() ? toQuantity(low) : null
  const idealStock = ideal.trim() ? toQuantity(ideal) : null
  const quantityInput = item.soldBy === 'weight' ? KILOS : UNITS
  const common = item.basePriceCents === null ? 'tapé à la caisse' : `${formatAmount(item.basePriceCents)} HTG`
  return (
    <Modal
      title={shelf.name}
      confirm="Enregistrer"
      ready={(!price.trim() || !!priceCents) && (!low.trim() || lowStockAt !== null) && (!ideal.trim() || idealStock !== null)}
      pending={save.isPending}
      error={save.error}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          { priceCents, lowStockAt, idealStock, available },
          {
            onSuccess: () => {
              toast(`${item.name} est à jour à ${shelf.name}`)
              onSaved({ ...shelf, priceCents, lowStockAt, idealStock, available })
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-5">
        <Check label="Vendu dans ce magasin" checked={available} onChange={setAvailable} />
        <Field label="Prix dans ce magasin (HTG)" hint={`Vide : le prix commun, ${common}.`}>
          <input {...AMOUNT} value={price} onChange={(e) => setPrice(e.target.value)} className={fieldClass} />
        </Field>
        {item.trackStock && (
          <div className="grid grid-cols-2 items-end gap-5">
            <Field label={`M’alerter à partir de${item.soldBy === 'weight' ? ' (kg)' : ''}`}>
              <input {...quantityInput} value={low} onChange={(e) => setLow(e.target.value)} className={fieldClass} />
            </Field>
            <Field label={`Quantité idéale${item.soldBy === 'weight' ? ' (kg)' : ''}`}>
              <input {...quantityInput} value={ideal} onChange={(e) => setIdeal(e.target.value)} className={fieldClass} />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  )
}
