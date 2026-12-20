import { MessageCircle, Plus } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMe } from '../auth/session'
import { formatAmount, formatQuantity, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { whatsappUrl } from '../receipt/paper'
import { Button, buttonClass, linkClass } from '../ui/Button'
import { FilesSheet } from '../ui/FilesSheet'
import { Badge, SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { ProductPhoto } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { useExistingPage, useFilters } from '../ui/useFilters'
import { CategoryDialog } from './CategoryDialog'
import { type Category, type ListedItem, useCategories, useItems } from './catalog'
import { FamilySheet } from './FamilySheet'
import { ItemSheet } from './ItemSheet'
import { LabelsSheet } from './LabelsSheet'
import { ModifiersSheet } from './ModifiersSheet'
import { PriceTag } from './PriceTag'

const PAGE_SIZE = { shelves: 24, list: 10 }

const TOOLS = [
  { to: 'supplements', label: 'Suppléments et choix' },
  { to: 'etiquettes', label: 'Étiquettes de prix' },
  { to: 'fichier', label: 'Importer, exporter' },
]

/** The shop's shelves. Opening an item slides its form over them: the place on the shelf is never lost. */
export function ItemsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const filters = useFilters()
  const { params, set, page } = filters
  const list = useRef<HTMLDivElement>(null)
  const [category, setCategory] = useState<Category | 'new' | null>(null)
  const categories = useCategories()

  const search = params.get('search') ?? ''
  const status = params.get('status') ?? ''
  const view = params.get('view') === 'list' ? 'list' : 'shelves'
  const size = PAGE_SIZE[view]
  const query = new URLSearchParams({ page: String(page), limit: String(size) })
  if (search) query.set('search', search)
  if (status) query.set('status', status)
  const items = useItems(query.toString())
  const { data } = items
  useExistingPage(filters, data?.products.length, data?.total)

  const address = params.toString()
  const close = () => navigate({ pathname: '/articles', search: address }, { replace: true })
  const lastPage = data !== undefined && page >= Math.ceil(data.total / size)
  // A new category shows at once, as a shelf to fill.
  const empty = !search && !status && lastPage ? (categories.data?.categories.filter((c) => c.itemCount === 0) ?? []) : []

  return (
    <section>
      <PageHeader
        title="Articles"
        action={
          <Link to={{ pathname: '/articles/nouveau', search: address }} className={buttonClass('main')}>
            <Plus className="size-5" aria-hidden="true" />
            Nouvel article
          </Link>
        }
      >
        {data && <LowSentence count={data.counts.low} />}
      </PageHeader>
      <nav aria-label="Outils des articles" className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
        {TOOLS.map(({ to, label }) => (
          <Link key={to} to={{ pathname: `/articles/${to}`, search: address }} className={linkClass}>
            {label}
          </Link>
        ))}
      </nav>

      <div className="mt-7 flex flex-wrap items-center gap-3">
        <div className="flex-[1_1_240px] max-md:basis-full">
          <SearchBox
            value={search}
            onSearch={(text) => set({ search: text })}
            label="Rechercher un article"
            placeholder="Nom, référence ou code-barres"
          />
        </div>
        <Segmented
          legend="Statut"
          options={[
            { id: '', label: 'En vente', count: data?.counts.selling },
            { id: 'low', label: 'À commander', count: data?.counts.low },
            { id: 'archived', label: 'Archivés', count: data?.counts.archived },
          ]}
          value={status}
          onChange={(next) => set({ status: next })}
        />
        <Segmented
          legend="Affichage"
          options={[
            { id: 'shelves', label: 'Étagères' },
            { id: 'list', label: 'Liste' },
          ]}
          value={view}
          onChange={(next) => set({ view: next === 'list' ? next : '' })}
        />
      </div>

      {status === 'low' && !!data?.counts.low && <SendLowList />}
      <div ref={list} className="scroll-mt-4">
        {items.isPending && <Loading className="mt-8">Chargement des articles…</Loading>}
        {items.isError && <Alert className="mt-8">{items.error.message}</Alert>}
        {data?.total === 0 &&
          (status === 'archived' && !search ? (
            <Empty title="Aucun article archivé">Un article archivé quitte la caisse, mais reste sur les anciens tickets.</Empty>
          ) : (
            <Empty title="Aucun article trouvé" action={<Button onClick={() => set({ search: '', status: '' })}>Retirer les filtres</Button>}>
              Essayez un autre mot ou un autre statut.
            </Empty>
          ))}
        {data && data.total > 0 && view === 'list' && <Table items={data.products} search={address} />}
        {data && view === 'shelves' && (
          <>
            {shelves(data.products).map((shelf) => {
              const own = categories.data?.categories.find((c) => c.id === shelf.categoryId)
              return (
                <Shelf key={shelf.categoryId ?? 'none'} name={shelf.name} count={shelf.count} onRename={own && (() => setCategory(own))}>
                  <ul className="shelf mt-2 grid grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">
                    {shelf.items.map((item) => (
                      <li key={item.id} className="grid px-1.5 pt-4.5 pb-3 md:px-2">
                        <Link
                          to={{ pathname: `/articles/${item.id}`, search: address }}
                          preventScrollReset
                          className="grid min-w-0 rounded-t-lg transition-transform hover:-translate-y-1.5"
                        >
                          <PriceTag tag={{ ...item, photo: imageUrl(item.photoId) }} className="rounded-t-lg border-b-0" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Shelf>
              )
            })}
            {empty.map((c) => (
              <Shelf key={c.id} name={c.name} count={0} onRename={() => setCategory(c)}>
                <p className="mt-2 border-bar border-b-8 pb-4 text-muted">Étagère vide : choisissez cette catégorie dans la fiche d’un article.</p>
              </Shelf>
            ))}
            {!search && (
              <Button onClick={() => setCategory('new')} className="mt-7">
                Ajouter une catégorie
              </Button>
            )}
          </>
        )}
        <Pagination
          page={page}
          size={size}
          total={data?.total ?? 0}
          unit="articles"
          onChange={(next) => {
            set({ page: next === 1 ? '' : String(next) })
            list.current?.scrollIntoView?.()
          }}
        />
      </div>

      {id && <OpenSheet key={id} id={id} onClose={close} />}
      {category && <CategoryDialog category={category === 'new' ? undefined : category} onClose={() => setCategory(null)} />}
    </section>
  )
}

/** /articles/12 is an item, /articles/famille-3 all the versions of one, /articles/variantes a new one with versions. */
function OpenSheet({ id, onClose }: { id: string; onClose: () => void }) {
  if (id === 'supplements') return <ModifiersSheet onClose={onClose} />
  if (id === 'etiquettes') return <LabelsSheet onClose={onClose} />
  if (id === 'fichier')
    return (
      <FilesSheet
        noun="article"
        exportPath="/store/products/export"
        importPath="/store/products/import"
        exportHelp="Tous vos articles en vente dans un fichier pour Excel ou LibreOffice, avec le stock de ce magasin."
        importHelp="Partez du fichier exporté : changez un prix, ajoutez des lignes, puis enregistrez-le en CSV. Une ligne avec un code met l’article à jour, une ligne sans code en crée un. Le stock des articles déjà là ne bouge pas."
        refresh={['items', 'item', 'family', 'categories', 'summary', 'stock']}
        onClose={onClose}
      />
    )
  if (id === 'variantes') return <FamilySheet id={undefined} onClose={onClose} />
  if (id.startsWith('famille-')) return <FamilySheet id={Number(id.slice('famille-'.length))} onClose={onClose} />
  return <ItemSheet id={id} onClose={onClose} />
}

/** The list of what is missing, as a message for whoever does the shopping. ponytail: the first hundred; nobody reads more on a phone. */
function SendLowList() {
  const items = useItems('status=low&limit=100').data?.products
  const store = useMe().data?.store.name ?? ''
  if (!items) return null
  const lines = items.map((i) => {
    const missing = (i.idealStock ?? 2 * (i.lowStockAt ?? 0)) - i.stock
    const unit = i.soldBy === 'weight' ? ' kg' : ''
    return `- ${i.name} : reste ${formatQuantity(i.stock)}${unit}${missing > 0 ? `, en prendre ${formatQuantity(missing)}${unit}` : ''}`
  })
  return (
    <a
      href={whatsappUrl(null, [`À commander pour ${store} :`, ...lines].join('\n'))}
      target="_blank"
      rel="noreferrer"
      className={`${buttonClass('line')} mt-4 w-fit`}
    >
      <MessageCircle className="size-5" aria-hidden="true" />
      Envoyer cette liste sur WhatsApp
    </a>
  )
}

function LowSentence({ count }: { count: number }) {
  const named = useItems('status=low&limit=3')
  const names = count <= 3 && named.data ? named.data.products.map((p) => p.name).join(', ') : ''
  if (count === 0) return <strong>Rien à commander.</strong>
  return (
    <>
      <strong>
        {plural(count, 'article')} à commander{names && ` : ${names}`}.
      </strong>{' '}
      Les étiquettes colorées sont sous leur seuil.
    </>
  )
}

/** The API sends the items shelf after shelf: this only cuts where the category changes. */
function shelves(items: ListedItem[]) {
  const result: Array<{ categoryId: number | null; name: string; count: number; items: ListedItem[] }> = []
  for (const item of items) {
    const last = result.at(-1)
    if (last && last.categoryId === item.categoryId) last.items.push(item)
    else result.push({ categoryId: item.categoryId, name: item.categoryName ?? 'Sans catégorie', count: item.categoryCount, items: [item] })
  }
  return result
}

type ShelfProps = { name: string; count: number; onRename: (() => void) | undefined; children: ReactNode }

function Shelf({ name, count, onRename, children }: ShelfProps) {
  return (
    <section className="mt-9">
      <header className="flex items-center justify-between gap-4">
        <h2 className="text-[1.35rem]">
          {name} <span className="ml-1.5 font-medium font-sans text-[15px] text-muted">{plural(count, 'article')}</span>
        </h2>
        {onRename && (
          <button type="button" onClick={onRename} aria-label={`Renommer ${name}`} className={linkClass}>
            Renommer
          </button>
        )}
      </header>
      {children}
    </section>
  )
}

const COLUMNS = ['Article', 'Catégorie', 'Prix', 'Coût', 'Marge', 'Vendus en 7 jours', 'Stock']
const cell = 'px-2 py-3 lg:px-3'
const wideOnly = `${cell} max-md:hidden`

/** The same items in figures. A phone keeps the name, the price and the stock. */
function Table({ items, search }: { items: ListedItem[]; search: string }) {
  return (
    <table className="mt-7 w-full text-left tabular-nums">
      <thead className="max-md:sr-only">
        <tr className="border-text border-b-2 text-muted">
          {COLUMNS.map((title, i) => (
            <th key={title} scope="col" className={`px-2 pb-3 font-semibold lg:px-3 ${i > 1 ? 'text-right' : ''}`}>
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr
            key={item.id}
            className="border-border border-b hover:bg-surface max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:py-2"
          >
            <td className={`${cell} max-md:py-1`}>
              <span className="flex items-center gap-3">
                <ProductPhoto src={imageUrl(item.photoId)} size="thumb" color={item.color} />
                <Link to={{ pathname: `/articles/${item.id}`, search }} preventScrollReset className={linkClass}>
                  {item.name}
                </Link>
              </span>
            </td>
            <td className={wideOnly}>{item.categoryName ?? 'Sans catégorie'}</td>
            <td className={`${cell} whitespace-nowrap text-right font-bold max-md:py-1`}>
              {item.priceCents === null ? 'À la caisse' : formatAmount(item.priceCents)}
            </td>
            <td className={`${wideOnly} whitespace-nowrap text-right`}>{item.costCents !== null && formatAmount(item.costCents)}</td>
            <td className={`${wideOnly} whitespace-nowrap text-right`}>
              {item.priceCents !== null && item.costCents !== null && `${Math.round((1 - item.costCents / item.priceCents) * 100)} %`}
            </td>
            <td className={`${wideOnly} text-right`}>{formatQuantity(item.soldThisWeek)}</td>
            <td className={`${cell} whitespace-nowrap text-right max-md:col-span-full max-md:-mt-3 max-md:py-1 max-md:pl-16 max-md:text-left`}>
              {!item.trackStock ? (
                item.composite ? (
                  'Composé'
                ) : (
                  'Non suivi'
                )
              ) : item.low ? (
                <Badge tone="warning">Reste {formatQuantity(item.stock)}</Badge>
              ) : (
                <>
                  {formatQuantity(item.stock)}
                  {item.soldBy === 'weight' && ' kg'}
                  <span className="md:hidden"> en stock</span>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
