import { useState } from 'react'
import { type ListedItem, useItems } from '../catalog/catalog'
import { formatQuantity } from '../lib/format'
import { imageUrl } from '../lib/image'
import { SearchBox } from './fields'
import { Alert, Loading } from './messages'
import { ProductPhoto } from './pictures'
import { Stepper } from './Stepper'

export type Line = { item: ListedItem; quantity: number }
type ItemPickerProps = { lines: Line[]; onChange: (lines: Line[]) => void; max?: (item: ListedItem) => number }

/** Chooses items and how many of each. The chosen ones stay on top while the search changes the others. */
export function ItemPicker({ lines, onChange, max = () => 100_000 }: ItemPickerProps) {
  const [search, setSearch] = useState('')
  const found = useItems(new URLSearchParams({ search, limit: '30' }).toString())
  const choices = found.data?.products.filter((p) => p.trackStock && max(p) > 0 && !lines.some((l) => l.item.id === p.id)) ?? []
  const setQuantity = (item: ListedItem, typed: string) => {
    const step = item.soldBy === 'weight' ? 1000 : 1
    const quantity = Math.min(max(item), Math.max(0, Math.floor((Number(typed) || 0) * step) / step))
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
                {formatQuantity(item.stock)}
                {item.soldBy === 'weight' && ' kg'} en stock
              </span>
            </span>
            <Stepper
              name={item.name}
              value={quantity ? String(quantity) : ''}
              max={max(item)}
              step={item.soldBy === 'weight' ? 0.001 : 1}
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
