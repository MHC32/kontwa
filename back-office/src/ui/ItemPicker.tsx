import { useState } from 'react'
import { type ListedItem, useItems } from '../catalog/catalog'
import { formatQuantity } from '../lib/format'
import { imageUrl } from '../lib/image'
import { SearchBox } from './fields'
import { Alert, Loading } from './messages'
import { ProductPhoto } from './pictures'
import { Stepper } from './Stepper'

export type PickedItem = Pick<ListedItem, 'id' | 'name' | 'photoId' | 'soldBy' | 'trackStock' | 'costCents' | 'stock'>
export type Line = { item: PickedItem; quantity: number }
type ItemPickerProps = {
  lines: Line[]
  onChange: (lines: Line[]) => void
  max?: (item: PickedItem) => number
  accepts?: (item: ListedItem) => boolean
  fractions?: boolean // half a bottle, even for an item sold by the unit
  pieces?: boolean // whole numbers, even for an item sold by the kilo: labels, not goods
}

/** Chooses items and how many of each. The chosen ones stay on top while the search changes the others. */
export function ItemPicker({ lines, onChange, max = () => 100_000, accepts = (item) => item.trackStock, fractions, pieces }: ItemPickerProps) {
  const [search, setSearch] = useState('')
  const found = useItems(new URLSearchParams({ search, limit: '30' }).toString())
  const choices = found.data?.products.filter((p) => accepts(p) && max(p) > 0 && !lines.some((l) => l.item.id === p.id)) ?? []
  const byThousandths = (item: PickedItem) => !pieces && (fractions || item.soldBy === 'weight')
  const setQuantity = (item: PickedItem, typed: string) => {
    const step = byThousandths(item) ? 1000 : 1
    const quantity = Math.min(max(item), Math.max(0, Math.floor((Number(typed) || 0) * step + 1e-6) / step))
    const known = lines.some((l) => l.item.id === item.id)
    const next = known ? lines.map((l) => (l.item.id === item.id ? { item, quantity } : l)) : [...lines, { item, quantity }]
    onChange(next.filter((l) => l.quantity > 0))
  }
  return (
    <div>
      <SearchBox value={search} onSearch={setSearch} label="Chercher un article" placeholder="Chercher un article" />
      <ul className="mt-2">
        {[...lines, ...choices.map((item) => ({ item, quantity: 0 }))].map(({ item, quantity }) => (
          <li key={item.id} className="flex items-center gap-3 border-border border-b py-2.5">
            <ProductPhoto src={imageUrl(item.photoId)} size="thumb" />
            <span className="min-w-0 flex-1">
              {item.name}
              <span className="block text-muted text-sm">
                {item.trackStock ? `${formatQuantity(item.stock)}${item.soldBy === 'weight' ? ' kg' : ''} en stock` : 'Stock non suivi'}
              </span>
            </span>
            <QuantityBox
              name={item.name}
              quantity={quantity}
              max={max(item)}
              step={byThousandths(item) ? 0.001 : 1}
              onChange={(typed) => setQuantity(item, typed)}
            />
          </li>
        ))}
      </ul>
      {found.isPending && <Loading className="mt-3">Chargement des articles…</Loading>}
      {found.isError && <Alert className="mt-3">{found.error.message}</Alert>}
      {found.data && !choices.length && !lines.length && <p className="mt-3 text-muted">Aucun article à choisir.</p>}
    </div>
  )
}

type QuantityBoxProps = { name: string; quantity: number; max: number; step: number; onChange: (typed: string) => void }

/** Keeps the text as typed: "0" and "0." are on the way to "0.5", not a quantity to take away. */
function QuantityBox({ quantity, onChange, ...box }: QuantityBoxProps) {
  const [text, setText] = useState(quantity ? String(quantity) : '')
  const value = (Number(text) || 0) === quantity ? text : quantity ? String(quantity) : ''
  return (
    <Stepper
      {...box}
      value={value}
      onChange={(typed) => {
        setText(typed)
        onChange(typed)
      }}
    />
  )
}
