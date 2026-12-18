import { useState } from 'react'
import { formatQuantity, parseDecimal } from '../lib/format'
import { fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Item, useAdjustStock } from './catalog'

const REASONS = { in: 'Livraison : ajouter', out: 'Perte ou casse : retirer', count: 'Inventaire : remplacer par le compte' }

/** Sends the movement, not the result: the till may sell while this window is open. */
export function StockDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const [reason, setReason] = useState<keyof typeof REASONS>('in')
  const [text, setText] = useState('')
  const adjust = useAdjustStock(item.id)

  const weight = item.soldBy === 'weight'
  const thousandths = parseDecimal(text, weight ? 3 : 0)
  const quantity = thousandths === null ? null : weight ? thousandths / 1000 : thousandths
  const ready = quantity !== null && quantity <= 999_999 && (reason === 'count' || quantity > 0)
  const unit = weight ? ' kg' : ''
  const after = quantity === null ? null : reason === 'count' ? quantity : item.stock + (reason === 'in' ? quantity : -quantity)

  return (
    <Modal
      title="Ajuster le stock"
      confirm="Enregistrer"
      ready={ready}
      pending={adjust.isPending}
      error={adjust.error}
      onSubmit={() =>
        quantity !== null &&
        adjust.mutate(reason === 'count' ? { count: quantity } : { add: reason === 'in' ? quantity : -quantity }, { onSuccess: onClose })
      }
      onClose={onClose}
    >
      <p className="mt-2 text-muted text-sm">
        {item.name} : {formatQuantity(item.stock)}
        {unit} en stock.
      </p>
      <label className="mt-5 block font-medium text-sm">
        Raison
        <select value={reason} onChange={(e) => setReason(e.target.value as keyof typeof REASONS)} className={`${fieldClass} mt-2 font-normal`}>
          {Object.entries(REASONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-5 block font-medium text-sm">
        Quantité{weight && ' (kg)'}
        <input
          inputMode={weight ? 'decimal' : 'numeric'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={`${fieldClass} mt-2 font-normal`}
        />
      </label>
      {ready && after !== null && (
        <p className="mt-3 text-sm">
          Nouveau stock :{' '}
          <strong>
            {formatQuantity(after)}
            {unit}
          </strong>
        </p>
      )}
    </Modal>
  )
}
