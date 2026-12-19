import { useState } from 'react'
import { AMOUNT, KILOS, toQuantity } from '../catalog/inputs'
import { formatHtg, lineTotalCents, parseDecimal } from '../lib/format'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import type { Product } from './till'

/** What an item cannot say by itself: how much it weighs, or what it costs today. */
export function ItemDialog({ item, onAdd, onClose }: { item: Product; onAdd: (quantity: number, priceCents: number) => void; onClose: () => void }) {
  const weighed = item.soldBy === 'weight'
  const [weight, setWeight] = useState('')
  const [price, setPrice] = useState('')
  const quantity = weighed ? (toQuantity(weight) ?? 0) : 1
  const priceCents = item.priceCents ?? parseDecimal(price, 2) ?? 0
  const ready = quantity > 0 && priceCents > 0
  return (
    <Modal
      title={item.name}
      confirm={ready ? `Ajouter ${formatHtg(lineTotalCents(priceCents, quantity))}` : 'Ajouter'}
      ready={ready}
      pending={false}
      error={null}
      onClose={onClose}
      onSubmit={() => onAdd(quantity, priceCents)}
    >
      <div className="mt-5 grid gap-5">
        {weighed && (
          <Field label="Poids (kg)" hint={item.priceCents === null ? undefined : `${formatHtg(item.priceCents)} le kg`}>
            <input {...KILOS} required value={weight} onChange={(e) => setWeight(e.target.value)} className={`${fieldClass} text-2xl`} />
          </Field>
        )}
        {item.priceCents === null && (
          <Field label={weighed ? 'Prix du kg (HTG)' : 'Prix (HTG)'}>
            <input {...AMOUNT} required value={price} onChange={(e) => setPrice(e.target.value)} className={`${fieldClass} text-2xl`} />
          </Field>
        )}
      </div>
    </Modal>
  )
}
