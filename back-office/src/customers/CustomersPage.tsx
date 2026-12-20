import { FileSpreadsheet, Plus } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { useHasRight } from '../auth/rights'
import { formatDate, formatPhone, formatWhole, plural } from '../lib/format'
import { Button, buttonClass } from '../ui/Button'
import { FilesSheet } from '../ui/FilesSheet'
import { Badge, SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { Segmented } from '../ui/Segmented'
import { useExistingPage, useFilters } from '../ui/useFilters'
import { CustomerForm, CustomerSheet } from './CustomerSheet'
import { type Customer, type CustomerFilter, useCustomers } from './customers'

const PAGE_SIZE = 25
const FILTERS: Array<{ id: CustomerFilter; label: string }> = [
  { id: 'all', label: 'Tous' },
  { id: 'waiting', label: 'Carte à donner' },
  { id: 'with', label: 'Avec une carte' },
  { id: 'without', label: 'Sans carte' },
]

export function CustomersPage() {
  const { id } = useParams()
  const mayChange = useHasRight('customers')
  const navigate = useNavigate()
  const filters = useFilters()
  const { params, set, page } = filters
  const search = params.get('search') ?? ''
  const card = FILTERS.find((f) => f.id === params.get('card'))?.id ?? 'all'
  const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
  if (search.length >= 2) query.set('search', search) // one letter finds everybody
  if (card !== 'all') query.set('card', card)
  const { data, error, isPending } = useCustomers(query.toString())
  useExistingPage(filters, data?.customers.length, data?.total)
  const open = (customerId: number | null) =>
    navigate({ pathname: customerId ? `/clients/${customerId}` : '/clients', search: params.toString() }, { replace: true })
  const filtered = search !== '' || card !== 'all'

  return (
    <section>
      <PageHeader
        title="Clients"
        action={
          <span className="flex flex-wrap gap-3">
            {mayChange && (
              <Link to={{ pathname: '/clients/fichier', search: params.toString() }} className={buttonClass('line')}>
                <FileSpreadsheet className="size-5" aria-hidden="true" />
                Importer, exporter
              </Link>
            )}
            <Link to={{ pathname: '/clients/nouveau', search: params.toString() }} className={buttonClass('main')}>
              <Plus className="size-5" aria-hidden="true" />
              Nouveau client
            </Link>
          </span>
        }
      >
        {data &&
          (data.counts.waiting > 0 ? (
            <>
              <strong>
                {plural(data.counts.waiting, 'client')} {data.counts.waiting > 1 ? 'ont' : 'a'} gagné une carte.
              </strong>{' '}
              Donnez-la à leur prochain passage.
            </>
          ) : (
            'Les mêmes dans tous vos magasins, avec leurs achats et leur carte.'
          ))}
      </PageHeader>
      <div className="mt-7 mb-4">
        <SearchBox value={search} onSearch={(text) => set({ search: text })} label="Rechercher un client" placeholder="Nom, téléphone ou numéro" />
      </div>
      <Segmented
        legend="Carte"
        options={FILTERS.map((f) => ({ ...f, count: data?.counts[f.id] }))}
        value={card}
        onChange={(next) => set({ card: next === 'all' ? '' : next })}
      />
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {isPending && <Loading className="mt-8">Chargement des clients…</Loading>}
      {data?.total === 0 &&
        (filtered ? (
          <Empty title="Aucun client trouvé" action={<Button onClick={() => set({ search: '', card: '' })}>Retirer les filtres</Button>} />
        ) : (
          <Empty title="Aucun client pour l’instant">Ajoutez-en un avec son nom et son téléphone, ou laissez la caisse le faire.</Empty>
        ))}
      {data && data.total > 0 && (
        <ul className="mt-6">
          {data.customers.map((c) => (
            <li key={c.id}>
              <Row customer={c} search={params.toString()} />
            </li>
          ))}
        </ul>
      )}
      <Pagination
        page={page}
        size={PAGE_SIZE}
        total={data?.total ?? 0}
        unit="clients"
        onChange={(next) => set({ page: next === 1 ? '' : String(next) })}
      />
      {id === 'nouveau' ? (
        <CustomerForm onClose={() => open(null)} onSaved={open} />
      ) : id === 'fichier' ? (
        <FilesSheet
          noun="client"
          exportPath="/customers/export"
          importPath="/customers/import"
          exportHelp="Tous vos clients dans un fichier pour Excel ou LibreOffice, avec leurs points. Gardez-le en lieu sûr : ce sont leurs numéros."
          importHelp="Il faut au moins une colonne « Nom ». Une ligne avec un numéro met le client à jour, une ligne sans numéro en ajoute un, avec ses points s’il en avait déjà. Les points des clients déjà là ne bougent pas."
          refresh={['customers', 'customer']}
          onClose={() => open(null)}
        />
      ) : (
        id && <CustomerSheet key={id} id={id} onClose={() => open(null)} />
      )}
    </section>
  )
}

const Row = ({ customer: c, search }: { customer: Customer; search: string }) => (
  <Link
    to={{ pathname: `/clients/${c.id}`, search }}
    preventScrollReset
    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2 py-4 hover:bg-surface"
  >
    <strong className="truncate font-semibold text-[1.05rem]">{c.fullName}</strong>
    <span className="text-right">
      {c.cardId ? <Badge tone="success">Carte</Badge> : c.cardEarned && <Badge tone="warning">Carte à donner</Badge>}
    </span>
    <span className="text-muted text-sm tabular-nums">
      Nº {c.number}, {c.phone ? formatPhone(c.phone) : 'sans téléphone'}
      {c.lastSaleAt && <span className="block">Dernier achat le {formatDate(c.lastSaleAt)}</span>}
    </span>
    <span className="self-start text-right text-sm tabular-nums">
      {c.saleCount ? (
        <>
          <strong>{formatWhole(c.spentCents)} HTG</strong>
          <span className="block text-muted">{plural(c.saleCount, 'achat')}</span>
        </>
      ) : (
        <span className="text-muted">Aucun achat</span>
      )}
    </span>
  </Link>
)
