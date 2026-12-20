import { useState } from 'react'
import { formatHtg, formatQuantity, plural } from '../lib/format'
import { Button } from '../ui/Button'
import { ItemPicker, type Line } from '../ui/ItemPicker'
import { Sheet, SheetForm } from '../ui/Sheet'

/** What the parts cost together, or null as soon as one cost is unknown. Rounded like the API. */
export const recipeCost = (parts: Line[]) =>
  parts.some((p) => p.item.costCents === null) ? null : Math.round(parts.reduce((sum, p) => sum + p.quantity * (p.item.costCents ?? 0), 0))

export const recipeText = (parts: Line[]) =>
  parts.map((p) => `${formatQuantity(p.quantity)}${p.item.soldBy === 'weight' ? ' kg' : ''} ${p.item.name}`).join(', ')

type RecipeSheetProps = { itemId: number | undefined; parts: Line[]; onSave: (parts: Line[]) => void; onClose: () => void }

/** What goes in one basket, one dish. Selling it, or making it ahead, takes these items from the stock. */
export function RecipeSheet({ itemId, parts, onSave, onClose }: RecipeSheetProps) {
  const [lines, setLines] = useState(parts)
  const cost = recipeCost(lines)
  return (
    <Sheet title="Articles qui le composent" onClose={onClose}>
      <SheetForm
        onSubmit={() => onSave(lines)}
        footer={
          <Button type="submit" variant="main" className="flex-1">
            {lines.length ? `Garder ${plural(lines.length, 'article')}` : 'Ne rien mettre dedans'}
          </Button>
        }
      >
        <p className="text-muted">
          Indiquez ce qu’il faut pour <strong className="text-text">un seul</strong>. Ces quantités sortent du stock.
          {lines.length > 0 && cost !== null && ` Coût : ${formatHtg(cost)}.`}
        </p>
        <ItemPicker lines={lines} fractions accepts={(item) => item.id !== itemId && !item.composite} onChange={setLines} />
      </SheetForm>
    </Sheet>
  )
}
