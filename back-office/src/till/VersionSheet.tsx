import { formatHtg, formatQuantity } from '../lib/format'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { type Line, type Product, useVersions } from './till'

type VersionSheetProps = { of: Product; lines: Line[]; onChoose: (version: Product) => void; onClose: () => void }

/** Which size, which colour: one tap on the right one puts it in the basket. */
export function VersionSheet({ of, lines, onChoose, onClose }: VersionSheetProps) {
  const versions = useVersions(of.familyId ?? 0)
  return (
    <Sheet title={of.familyName ?? of.name} onClose={onClose}>
      {versions.isPending && <Loading className="p-7">Chargement des variantes…</Loading>}
      {versions.error && <Alert className="m-7">{versions.error.message}</Alert>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3 p-5">
        {versions.data?.products.map((v) => {
          const inBasket = lines.filter((l) => l.item.id === v.id).reduce((sum, l) => sum + l.quantity, 0)
          return (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => onChoose(v)}
                className={`flex h-full min-h-24 w-full flex-col gap-1 rounded-[14px] border-2 p-3.5 text-left active:scale-[.97] ${inBasket ? 'border-strong' : 'border-border'}`}
              >
                <strong className="font-display text-lg leading-tight">{v.optionValues?.join(', ')}</strong>
                <span className="tabular-nums">{v.priceCents === null ? 'Prix libre' : formatHtg(v.priceCents)}</span>
                <span className="mt-auto text-muted text-sm">
                  {v.trackStock && (v.stock <= 0 ? <span className="font-semibold text-danger">Épuisé ?</span> : `Reste ${formatQuantity(v.stock)}`)}
                  {inBasket > 0 && <span className="block font-semibold text-text">{formatQuantity(inBasket)} dans le panier</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Sheet>
  )
}
