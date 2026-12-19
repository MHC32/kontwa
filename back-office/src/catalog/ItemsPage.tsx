import { Plus, Tags } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { formatHtg, formatQuantity } from '../lib/format'
import { buttonClass, linkClass } from '../ui/Button'
import { Badge, Filter, LoadMore, SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { ProductPhoto } from '../ui/pictures'
import { type ItemRow, useCategories, useItems } from './catalog'

export function ItemsPage() {
  const [params, setParams] = useSearchParams()
  const categories = useCategories()
  const search = params.get('search') ?? ''
  const query = new URLSearchParams()
  for (const name of ['search', 'categoryId', 'status']) {
    const value = params.get(name)
    if (value) query.set(name, value)
  }
  const items = useItems(query.toString())
  const rows = items.data?.pages.flatMap((page) => page.products) ?? []

  const set = (name: string, value: string) =>
    setParams(
      (current) => {
        if (value) current.set(name, value)
        else current.delete(name)
        return current
      },
      { replace: true },
    )

  return (
    <section>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[clamp(2rem,3.3vw,2.9rem)] leading-[1.1]">Articles</h1>
        <div className="flex gap-3">
          <Link to="/articles/categories" className={buttonClass('line')}>
            <Tags className="size-5" aria-hidden="true" />
            Catégories
          </Link>
          <Link to="/articles/nouveau" className={buttonClass('main')}>
            <Plus className="size-5" aria-hidden="true" />
            Nouvel article
          </Link>
        </div>
      </header>

      <div className="mt-7 grid grid-cols-2 items-end gap-4 lg:grid-cols-[1fr_14rem_14rem]">
        <div className="max-lg:col-span-2">
          <SearchBox value={search} onSearch={(v) => set('search', v)} label="Rechercher un article" placeholder="Nom, référence ou code-barres" />
        </div>
        <Filter label="Catégorie" value={params.get('categoryId') ?? ''} onChange={(v) => set('categoryId', v)}>
          <option value="">Toutes</option>
          {categories.data?.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Filter>
        <Filter label="Statut" value={params.get('status') ?? ''} onChange={(v) => set('status', v)}>
          <option value="">En vente</option>
          <option value="low">Stock bas</option>
          <option value="archived">Archivés</option>
        </Filter>
      </div>

      <div className="mt-8">
        {items.isPending ? (
          <Loading>Chargement des articles…</Loading>
        ) : rows.length > 0 ? (
          <ItemsTable rows={rows} />
        ) : (
          !items.isError && <Empty>Aucun article ne correspond.</Empty>
        )}
        {items.isError && <Alert className="mt-4">{items.error.message}</Alert>}
        <LoadMore query={items} />
      </div>
    </section>
  )
}

function ItemsTable({ rows }: { rows: ItemRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="max-md:sr-only">
        <tr className="border-border border-b">
          {['Article', 'Référence', 'Prix', 'Coût', 'Stock', 'Statut'].map((title) => (
            <th key={title} scope="col" className="px-3 md:max-lg:px-2 pb-4 font-medium">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((item) => (
          <tr key={item.id} className="border-border border-b hover:bg-surface max-md:grid max-md:grid-cols-[1fr_auto] max-md:py-2">
            <td className="px-3 md:max-lg:px-2 py-2 md:py-4">
              <div className="flex items-center gap-3">
                <ProductPhoto src={null} size="thumb" />
                <span>
                  <Link to={`/articles/${item.id}`} className={linkClass}>
                    {item.name}
                  </Link>
                  <span className="block text-muted text-xs">{item.categoryName ?? 'Sans catégorie'}</span>
                </span>
              </div>
            </td>
            <td className="px-3 md:max-lg:px-2 py-2 text-muted max-md:hidden">{item.sku ?? '—'}</td>
            <td className="whitespace-nowrap px-3 md:max-lg:px-2 py-2 font-semibold max-md:text-right">
              {item.priceCents === null ? <span className="font-normal text-muted">À saisir</span> : formatHtg(item.priceCents)}
              {item.soldBy === 'weight' && <span className="font-normal text-muted"> / kg</span>}
            </td>
            <td className="whitespace-nowrap px-3 md:max-lg:px-2 py-2 text-muted max-md:hidden">
              {item.costCents === null ? '—' : formatHtg(item.costCents)}
            </td>
            <td className="whitespace-nowrap px-3 md:max-lg:px-2 py-2 text-muted">
              <span className="md:hidden">Stock : </span>
              {item.trackStock ? formatQuantity(item.stock) : 'Non suivi'}
              {item.trackStock && item.soldBy === 'weight' && ' kg'}
            </td>
            <td className="px-3 md:max-lg:px-2 py-2 max-md:text-right">
              {item.archived ? (
                <Badge tone="muted">Archivé</Badge>
              ) : item.low ? (
                <Badge tone="warning">Stock bas</Badge>
              ) : (
                <Badge tone="success">En vente</Badge>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
