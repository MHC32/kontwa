import { ChefHat, Lock, ReceiptText, ScanLine, ShoppingBasket, Star, Wallet } from 'lucide-react'
import { useRef, useState } from 'react'
import { type Option, useModifiers } from '../catalog/modifiers'
import { Bell } from '../layout/Bell'
import { formatHtg, formatQuantity, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { useSendOnce } from '../lib/send-once'
import { useOpenRestaurant } from '../settings/restaurant'
import { useMyShift } from '../shifts/shifts'
import { Button } from '../ui/Button'
import { SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { ProductPhoto, StoreLogo } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { Sheet } from '../ui/Sheet'
import { useWide } from '../ui/useWide'
import { BasketPanel } from './BasketPanel'
import { ChoicesDialog } from './ChoicesDialog'
import { Drawer } from './Drawer'
import type { Seller, TillStore } from './device'
import { ItemDialog } from './ItemDialog'
import { Kitchen } from './Kitchen'
import { OpenTickets, OpenTicketsButton, PutAside } from './OpenTickets'
import { PaySheet } from './PaySheet'
import { SaleDone } from './SaleDone'
import { canScan, Scanner } from './Scanner'
import { savedStation, saveStation } from './slips'
import { TillTickets } from './TillTickets'
import {
  type Basket,
  EMPTY,
  findByCode,
  lineKey,
  type Product,
  type Sale,
  tiles,
  totals,
  useCategories,
  useFavorites,
  useOfflineCopies,
  useProducts,
  withItem,
} from './till'
import { VersionSheet } from './VersionSheet'
import { WaitingSales } from './WaitingSales'

type SellProps = { store: TillStore; seller: Seller; basket: Basket; onBasket: (basket: Basket) => void; onLock: () => void }
type Open =
  | 'basket'
  | 'pay'
  | 'drawer'
  | 'tickets'
  | 'scan'
  | 'aside'
  | 'open'
  | { ask: Product }
  | { choices: Product; quantity: number; price: number }
  | { family: Product }
  | { done: Sale }
  | null

const headerButton = 'grid size-11 place-items-center rounded-[10px] hover:bg-wall-deep'
const FAVORITES = 'favoris' // the tab, beside the ids of the categories

export function Sell({ store, seller, basket: saved, onBasket, onLock }: SellProps) {
  const restaurant = useOpenRestaurant()
  // Most orders are eaten here. In a shop, the question is never asked.
  const basket = { ...saved, service: restaurant ? (saved.service ?? 'here') : null }
  const [cooking, setCooking] = useState(() => savedStation() !== null)
  const wide = useWide()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<string | null>(null) // null: the till opens on its favorites, if the shop has any
  const [open, setOpen] = useState<Open>(null)
  const [heard, setHeard] = useState('') // what the last scan found
  const favorites = useFavorites()
  const anyFavorite = (favorites.data?.products.length ?? 0) > 0
  // The favorites gone meanwhile, the tab goes with them.
  const tab = chosen === null || (chosen === FAVORITES && !anyFavorite) ? (anyFavorite ? FAVORITES : '') : chosen
  // A search from the favorites looks through the whole shop: the first tab must not hide the other items.
  const onFavorites = tab === FAVORITES && !search
  const category = tab === FAVORITES ? null : Number(tab) || null
  const searchedProducts = useProducts(search, category)
  // Until the favorites are known, nothing: "Tout" would show for a moment, then give way.
  const products = onFavorites || (chosen === null && favorites.isPending && !search) ? favorites : searchedProducts
  const categories = useCategories()
  const shelves = categories.data?.categories.filter((c) => c.soldHere) ?? []
  const shift = useMyShift()
  useOfflineCopies()
  useModifiers() // ready before the first item that asks something
  // These two outlive the payment window: closing it and paying again is still the same sale.
  const sale = useSendOnce()
  const mobile = useSendOnce()
  const latest = useRef(basket) // two quick scans must both land in the basket
  latest.current = basket
  const change = (next: Basket) => {
    latest.current = next
    onBasket(next)
  }

  const count = basket.lines.length
  const { total } = totals(basket)
  const mustOpen = shift.data?.required && !shift.data.shift

  const put = (item: Product, quantity: number, unitPriceCents: number, options: Option[] = []) => {
    change({ ...latest.current, lines: withItem(latest.current.lines, item, quantity, unitPriceCents, options) })
    navigator.vibrate?.(15)
  }
  const add = (item: Product, quantity: number, price: number) => {
    if (item.modifierIds.length) setOpen({ choices: item, quantity, price })
    else put(item, quantity, price)
  }
  const choose = (item: Product) => {
    if (item.soldBy === 'weight' || item.priceCents === null) setOpen({ ask: item })
    else add(item, 1, item.priceCents)
  }
  const scanned = async (code: string) => {
    try {
      const item = await findByCode(code)
      setHeard(item ? `${item.name} ajouté` : `Aucun article avec le code ${code}`)
      if (item) choose(item)
      return item !== null
    } catch (error) {
      setHeard(error instanceof Error ? error.message : '')
      return false
    }
  }
  const searched = async (text: string) => {
    setSearch(text)
    // A hand-held scanner types the code like a keyboard.
    if (/^\d{8,14}$/.test(text) && (await scanned(text))) setSearch('')
  }

  // Softened: a whole row of bright tiles would hide the few colours chosen item by item.
  const shelfColor = (id: number | null) => {
    const color = categories.data?.categories.find((c) => c.id === id)?.color
    return color ? `color-mix(in oklab, ${color}, white 60%)` : null
  }

  const showKitchen = (on: boolean) => {
    saveStation(on ? '' : null)
    setCooking(on)
  }
  if (cooking && restaurant) return <Kitchen stations={restaurant.stations} onLeave={() => showKitchen(false)} />

  const panel = <BasketPanel basket={basket} onChange={change} onPay={() => setOpen('pay')} onAside={() => setOpen('aside')} blocked={!!mustOpen} />
  return (
    <div className="flex min-h-dvh flex-col md:h-dvh">
      <header className="flex items-center gap-3 bg-wall px-4 py-3 text-on-wall">
        <StoreLogo name={store.name} src={imageUrl(store.logoId)} size="small" />
        <h1 className="min-w-0 flex-1 truncate text-lg leading-tight">
          {store.name}
          <span className="block truncate font-normal font-sans text-on-soft text-sm tracking-normal">{seller.fullName}</span>
        </h1>
        {restaurant && restaurant.stations.length > 0 && (
          <button type="button" onClick={() => showKitchen(true)} aria-label="Cuisine" className={headerButton}>
            <ChefHat className="size-6" aria-hidden="true" />
          </button>
        )}
        <button type="button" onClick={() => setOpen('tickets')} aria-label="Tickets" className={headerButton}>
          <ReceiptText className="size-6" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setOpen('drawer')} aria-label="Ma caisse" className={`${headerButton} relative`}>
          <Wallet className="size-6" aria-hidden="true" />
          {shift.data?.shift && <span aria-hidden="true" className="absolute top-2 right-2 size-2.5 rounded-full bg-accent" />}
        </button>
        <Bell className={headerButton} />
        <button type="button" onClick={onLock} aria-label="Verrouiller la caisse" className={headerButton}>
          <Lock className="size-5" aria-hidden="true" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className={`min-w-0 flex-1 px-4 pt-1 md:overflow-y-auto md:px-6 md:pb-6 ${count ? 'pb-28' : 'pb-6'}`}>
          {mustOpen && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-warning-soft p-4 text-warning">
              <p className="font-semibold">Ouvrez votre caisse avant la première vente.</p>
              <Button onClick={() => setOpen('drawer')} className="text-text">
                Ouvrir ma caisse
              </Button>
            </div>
          )}
          <WaitingSales storeId={store.id} />
          <OpenTicketsButton onClick={() => setOpen('open')} />
          {/* Always at hand, however far the seller has scrolled */}
          <div className="sticky top-0 z-10 -mx-4 bg-bg px-4 py-3 md:-mx-6 md:px-6">
            <div className="flex gap-3">
              <SearchBox value={search} onSearch={searched} label="Chercher un article" placeholder="Article ou code-barres" />
              {canScan() && (
                <Button
                  aria-label="Scanner un article"
                  onClick={() => {
                    setHeard('')
                    setOpen('scan')
                  }}
                >
                  <ScanLine className="size-6" aria-hidden="true" />
                </Button>
              )}
            </div>
            {(anyFavorite || (categories.data && categories.data.categories.length > 0)) && (
              <div className="mt-4">
                <Segmented
                  legend="Catégorie"
                  options={[
                    ...(anyFavorite
                      ? [{ id: FAVORITES, label: 'Favoris', icon: <Star aria-hidden="true" className="mr-1.5 inline size-4 align-[-2px]" /> }]
                      : []),
                    { id: '', label: 'Tout' },
                    ...shelves.map((c) => ({ id: String(c.id), label: c.name })),
                  ]}
                  value={tab}
                  onChange={setChosen}
                />
              </div>
            )}
          </div>
          {products.error && <Alert className="mt-5">{products.error.message}</Alert>}
          {products.isPending && <Loading className="mt-5">Chargement des articles…</Loading>}
          {products.data?.products.length === 0 && (
            <Empty title="Aucun article">{search ? 'Essayez un autre mot.' : 'Ajoutez vos articles dans le back-office.'}</Empty>
          )}
          <ul className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-3">
            {tiles(products.data?.products ?? []).map((versions) => {
              const [first] = versions as [Product]
              const ids = new Set(versions.map((v) => v.id))
              return (
                <li key={first.id}>
                  <Tile
                    versions={versions}
                    color={first.color ?? shelfColor(first.categoryId)}
                    inBasket={basket.lines.filter((l) => ids.has(l.item.id)).reduce((sum, l) => sum + l.quantity, 0)}
                    onChoose={() => (versions.length > 1 ? setOpen({ family: first }) : choose(first))}
                  />
                </li>
              )
            })}
          </ul>
        </main>
        {wide && (
          <aside aria-label="Panier" className="flex w-[380px] shrink-0 flex-col border-border border-l bg-surface">
            {panel}
          </aside>
        )}
      </div>

      {!wide && count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 bg-linear-to-t from-60% from-bg to-transparent px-4 pt-6 pb-4">
          <button
            type="button"
            onClick={() => setOpen('basket')}
            className="flex w-full items-center gap-3 rounded-[16px] bg-accent px-5 py-4 font-bold text-lg text-on-accent shadow-[0_10px_22px_-10px_#1a1c38]"
          >
            <ShoppingBasket className="size-6" aria-hidden="true" />
            {plural(count, 'article')}
            <span className="ml-auto font-display text-xl tabular-nums">{formatHtg(total)}</span>
          </button>
        </div>
      )}

      {open === 'basket' && !wide && (
        <Sheet title="Panier" onClose={() => setOpen(null)}>
          {panel}
        </Sheet>
      )}
      {open === 'pay' && (
        <PaySheet
          basket={basket}
          saleId={sale.idFor({
            lines: basket.lines.map((l) => [lineKey(l), l.quantity, l.unitPriceCents]),
            d: basket.discounts.map((d) => d.id),
            c: basket.buyer?.id,
            o: basket.open?.id,
            s: basket.service,
          })}
          mobile={mobile}
          seller={seller}
          storeId={store.id}
          onClose={() => setOpen(null)}
          onSold={(done) => {
            sale.renew()
            mobile.renew()
            change(EMPTY)
            setOpen({ done })
          }}
        />
      )}
      {open === 'aside' && (
        <PutAside
          basket={basket}
          onClose={() => setOpen(null)}
          onDone={() => {
            change(EMPTY)
            setOpen(null)
          }}
        />
      )}
      {open === 'open' && (
        <OpenTickets
          busy={count > 0}
          store={store}
          seller={seller}
          onTable={(table) => {
            change({ ...basket, service: 'here', table })
            setOpen(null)
          }}
          onClose={() => setOpen(null)}
          onOpen={(next) => {
            change(next)
            setOpen(wide ? null : 'basket')
          }}
        />
      )}
      {open === 'drawer' && <Drawer seller={seller} onClose={() => setOpen(null)} />}
      {open === 'tickets' && <TillTickets onClose={() => setOpen(null)} />}
      {open === 'scan' && <Scanner status={heard} onCode={scanned} onClose={() => setOpen(null)} />}
      {typeof open === 'object' && open && 'family' in open && (
        <VersionSheet
          of={open.family}
          lines={basket.lines}
          onClose={() => setOpen(null)}
          onChoose={(version) => {
            setOpen(null)
            choose(version)
          }}
        />
      )}
      {typeof open === 'object' && open && 'ask' in open && (
        <ItemDialog
          item={open.ask}
          onClose={() => setOpen(null)}
          onAdd={(quantity, price) => {
            setOpen(null)
            add(open.ask, quantity, price)
          }}
        />
      )}
      {typeof open === 'object' && open && 'choices' in open && (
        <ChoicesDialog
          item={open.choices}
          unitPriceCents={open.price}
          onClose={() => setOpen(null)}
          onAdd={(options) => {
            put(open.choices, open.quantity, open.price, options)
            setOpen(null)
          }}
        />
      )}
      {typeof open === 'object' && open && 'done' in open && (
        <SaleDone sale={open.done} store={store} seller={seller} onClose={() => setOpen(null)} />
      )}
    </div>
  )
}

type TileProps = { versions: Product[]; color: string | null | undefined; inBasket: number; onChoose: () => void }

function Tile({ versions, color, inBasket, onChoose }: TileProps) {
  const [item] = versions as [Product]
  const several = versions.length > 1
  const out = versions.every((v) => v.trackStock && v.stock <= 0)
  const prices = versions.map((v) => v.priceCents)
  const lowest = prices.includes(null) ? null : Math.min(...(prices as number[]))
  const photoId = versions.find((v) => v.photoId)?.photoId ?? null
  return (
    <button
      type="button"
      onClick={onChoose}
      className={`relative flex h-full w-full flex-col gap-2 rounded-[14px] border-2 bg-surface p-2.5 text-left transition-transform active:scale-[.97] ${
        inBasket ? 'border-strong' : 'border-border'
      }`}
    >
      <ProductPhoto src={imageUrl(photoId)} size="wide" color={color} />
      <span className="font-semibold leading-tight">{several ? item.familyName : item.name}</span>
      {item.description && <span className="line-clamp-2 text-muted text-sm leading-tight">{item.description}</span>}
      <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
        <strong className="font-display text-base tabular-nums">
          {lowest === null ? 'Prix libre' : `${prices.some((p) => p !== lowest) ? 'dès ' : ''}${formatHtg(lowest)}`}
        </strong>
        {/* A count can be wrong: the seller is warned, never stopped. */}
        {out ? (
          <span className="font-semibold text-danger">Épuisé ?</span>
        ) : several ? (
          <span className="text-muted">{versions.length} choix</span>
        ) : (
          item.soldBy === 'weight' && <span className="text-muted">le kg</span>
        )}
      </span>
      {inBasket > 0 && (
        <span className="absolute top-1 right-1 min-w-8 rounded-full bg-strong px-2 py-1 text-center font-bold text-on-strong text-sm tabular-nums">
          {formatQuantity(inBasket)}
          <span className="sr-only"> dans le panier</span>
        </span>
      )}
    </button>
  )
}
