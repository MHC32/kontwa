import { useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { formatAmount, formatWhole, plural } from '../lib/format'
import { Barcode } from '../ui/Barcode'
import { Button } from '../ui/Button'
import { ItemPicker, type Line } from '../ui/ItemPicker'
import { Alert } from '../ui/messages'
import { Segmented } from '../ui/Segmented'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type ListedItem, useCatalogChange } from './catalog'

const MAX_LABELS = 500
/** The two papers found in a shop: a sheet of stickers for the office printer, a roll for a label printer. */
const PAPERS = {
  a4: {
    label: 'Feuille A4 (24 étiquettes)',
    page: 'size: A4; margin: 0',
    sheet: 'grid grid-cols-[repeat(3,70mm)]',
    tag: 'h-[37mm] w-[70mm] p-[4mm]',
  },
  roll: { label: 'Rouleau 50 × 30 mm', page: 'size: 50mm 30mm; margin: 0', sheet: '', tag: 'h-[30mm] w-[50mm] break-after-page p-[2.5mm]' },
}
type Printed = Line & { item: ListedItem }

/** Price labels to stick on the items or on the shelf. An item without a barcode can be given one, read by the till like any other. */
export function LabelsSheet({ onClose }: { onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([])
  const [paper, setPaper] = useState<keyof typeof PAPERS>('a4')
  const [codes, setCodes] = useState<Record<number, string>>({}) // given just now: the chosen lines keep the item as it was
  const codeOf = ({ item }: Printed) => codes[item.id] ?? item.barcode
  const chosen = lines as Printed[] // the picker hands back the items of the list, whole
  const count = chosen.reduce((sum, l) => sum + l.quantity, 0)
  const without = chosen.filter((l) => !codeOf(l))
  const give = useCatalogChange((productIds: number[]) =>
    api<{ products: Array<{ id: number; barcode: string }> }>('/store/products/barcodes', { method: 'POST', body: { productIds } }),
  )
  return (
    <Sheet title="Étiquettes de prix" onClose={onClose}>
      <SheetForm
        onSubmit={() => window.print()}
        footer={
          <Button type="submit" variant="main" disabled={!count || count > MAX_LABELS} className="flex-1">
            {count ? `Imprimer ${plural(count, 'étiquette')}` : 'Imprimer'}
          </Button>
        }
      >
        <Segmented
          legend="Papier"
          options={Object.entries(PAPERS).map(([id, { label }]) => ({ id: id as keyof typeof PAPERS, label }))}
          value={paper}
          onChange={setPaper}
        />
        {count > MAX_LABELS && <Alert>{MAX_LABELS} étiquettes au plus à la fois.</Alert>}
        {without.length > 0 && (
          <div className="rounded-[10px] bg-bg p-4">
            <p>{plural(without.length, 'article')} sans code-barres : l’étiquette n’aura que le nom et le prix.</p>
            <Button
              pending={give.isPending}
              className="mt-3"
              onClick={() =>
                give.mutate(
                  without.map((l) => l.item.id),
                  { onSuccess: ({ products }) => setCodes({ ...codes, ...Object.fromEntries(products.map((p) => [p.id, p.barcode])) }) },
                )
              }
            >
              Leur donner un code-barres
            </Button>
          </div>
        )}
        {give.error && <Alert>{give.error.message}</Alert>}
        <p className="text-muted">Combien d’étiquettes pour chaque article ?</p>
        <ItemPicker lines={lines} max={() => MAX_LABELS} pieces accepts={() => true} onChange={setLines} />
      </SheetForm>
      {count > 0 &&
        count <= MAX_LABELS &&
        createPortal(
          <div className="print-only">
            <style>{`@page { ${PAPERS[paper].page} }`}</style>
            <div className={PAPERS[paper].sheet}>
              {chosen.flatMap((line) =>
                Array.from({ length: line.quantity }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: identical copies of one label
                  <PriceLabel key={`${line.item.id}-${i}`} item={line.item} code={codeOf(line)} className={PAPERS[paper].tag} />
                )),
              )}
            </div>
          </div>,
          document.body,
        )}
    </Sheet>
  )
}

function PriceLabel({ item, code, className }: { item: ListedItem; code: string | null; className: string }) {
  const { priceCents: cents } = item
  return (
    <div className={`flex break-inside-avoid flex-col overflow-hidden bg-white text-black leading-tight ${className}`}>
      <p className="line-clamp-2 font-semibold text-[9pt]">{item.name}</p>
      {cents !== null && (
        <p className="font-display font-extrabold text-[15pt]">
          {cents % 100 ? formatAmount(cents) : formatWhole(cents)} HTG{item.soldBy === 'weight' && ' / kg'}
        </p>
      )}
      {code && (
        <div className="mt-auto">
          <Barcode text={code} className="block h-[8mm] w-full" />
          <p className="text-center font-receipt text-[7pt]">{code}</p>
        </div>
      )}
    </div>
  )
}
