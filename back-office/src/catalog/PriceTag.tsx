import { formatAmount, formatQuantity, formatWhole } from '../lib/format'
import { ProductPhoto } from '../ui/pictures'
import { StockGauge } from '../ui/StockGauge'
import type { ItemRow } from './catalog'

export type Tag = Pick<ItemRow, 'name' | 'priceCents' | 'soldBy' | 'trackStock' | 'stock' | 'lowStockAt' | 'low'> & {
  photo: string | null
  available?: boolean
  color?: string | null
}

/** The label under a product on a shop's shelf. It changes colour when the product has to be ordered. */
export function PriceTag({ tag, className = '' }: { tag: Tag; className?: string }) {
  const { name, priceCents, stock, lowStockAt, low } = tag
  const kilos = tag.soldBy === 'weight'
  return (
    <span
      className={`flex min-w-0 flex-col border px-3 pt-3.5 pb-3 text-left leading-tight tabular-nums md:px-[.95rem] ${
        low ? 'border-accent bg-accent text-on-accent' : 'border-border bg-surface text-text'
      } ${className}`}
    >
      <span className="-mx-1.5 -mt-2 mb-[.7rem]">
        <ProductPhoto src={tag.photo} size="wide" color={tag.color} className={low ? 'bg-surface text-on-tint' : undefined} />
      </span>
      <span className="line-clamp-2 font-bold">{name || 'Nom de l’article'}</span>
      <span className="mt-auto font-display font-extrabold text-[1.7rem] leading-[1.1] md:text-[2rem]">
        {priceCents === null ? (
          <span className="font-sans font-semibold text-sm">Prix à la caisse</span>
        ) : (
          <>
            {priceCents % 100 ? formatAmount(priceCents) : formatWhole(priceCents)}{' '}
            <span className="font-sans font-semibold text-sm">HTG{kilos && ' / kg'}</span>
          </>
        )}
      </span>
      <span className={`mt-1.5 text-sm ${low ? '' : 'text-muted'}`}>
        {tag.available === false ? (
          'Pas vendu dans ce magasin'
        ) : tag.trackStock ? (
          <>
            <span className="mb-1.5 block">
              <StockGauge stock={stock} lowStockAt={lowStockAt} onTag={low ? 'low' : 'calm'} />
            </span>
            {low ? (
              <>
                <strong>Reste {formatQuantity(stock)}</strong>, seuil {formatQuantity(lowStockAt ?? 0)}
              </>
            ) : (
              `${formatQuantity(stock)}${kilos ? ' kg' : ''} en stock`
            )}
          </>
        ) : (
          'Stock non suivi'
        )}
      </span>
    </span>
  )
}
