import { Plus } from 'lucide-react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { formatDate, formatDay, formatWhole, plural } from '../lib/format'
import { buttonClass } from '../ui/Button'
import { Badge } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { OrderForm } from './OrderForm'
import { OrderSheet } from './OrderSheet'
import { type OrderRow, type Supplier, useOrders, useSuppliers } from './purchases'
import { SupplierSheet } from './SupplierSheet'

const SECTIONS = [
  { id: 'commandes', label: 'Commandes', add: 'Nouvelle commande' },
  { id: 'carnet', label: 'Fournisseurs', add: 'Nouveau fournisseur' },
] as const

export function PurchasesPage() {
  const { section = 'commandes', id } = useParams()
  const navigate = useNavigate()
  const orders = useOrders()
  const suppliers = useSuppliers()
  const current = SECTIONS.find((s) => s.id === section)
  if (!current) return <Navigate to="/fournisseurs" replace />
  const close = () => navigate(`/fournisseurs/${section}`)
  const coming = orders.data?.orders.filter((o) => o.status === 'ordered') ?? []
  const error = orders.error ?? suppliers.error
  return (
    <section>
      <PageHeader
        title="Fournisseurs"
        action={
          <Link to={`/fournisseurs/${section}/nouveau`} className={buttonClass('main')}>
            <Plus className="size-5" aria-hidden="true" />
            {current.add}
          </Link>
        }
      >
        {orders.data &&
          (coming.length ? (
            <>
              <strong>
                {plural(coming.length, 'commande')} en route, pour {formatWhole(coming.reduce((sum, o) => sum + o.totalCents, 0))} HTG.
              </strong>{' '}
              À l’arrivée, recevez la commande : le stock et le coût d’achat se mettent à jour.
            </>
          ) : (
            'Rien en route. Commandez par carton, vendez à l’unité : Kontwa fait le calcul.'
          ))}
      </PageHeader>
      <div className="mt-7">
        <Segmented legend="Partie" options={SECTIONS} value={current.id} onChange={(next) => navigate(`/fournisseurs/${next}`)} />
      </div>
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {(orders.isPending || suppliers.isPending) && <Loading className="mt-8">Chargement…</Loading>}
      {section === 'commandes' && orders.data && <Orders orders={orders.data.orders} />}
      {section === 'carnet' && suppliers.data && <Book suppliers={suppliers.data.suppliers} />}

      {section === 'commandes' && id === 'nouveau' && <OrderForm onClose={close} />}
      {section === 'commandes' && id && id !== 'nouveau' && <OrderSheet key={id} id={id} onClose={close} />}
      {section === 'carnet' && id && suppliers.data && (
        <SupplierSheet key={id} supplier={suppliers.data.suppliers.find((s) => String(s.id) === id)} onClose={close} />
      )}
    </section>
  )
}

export function OrderBadge({ order: o }: { order: OrderRow }) {
  if (o.status === 'draft') return <Badge tone="muted">Brouillon</Badge>
  if (o.status === 'cancelled') return <Badge tone="muted">Annulée</Badge>
  if (o.status === 'closed') return <Badge tone="success">Reçue</Badge>
  return <Badge tone="warning">{o.partlyReceived ? 'Reçue en partie' : 'En route'}</Badge>
}

function Orders({ orders }: { orders: OrderRow[] }) {
  if (!orders.length) return <Empty title="Aucune commande">La première se prépare en une minute : un fournisseur, des articles, des cartons.</Empty>
  return (
    <ul className="mt-6">
      {orders.map((o) => (
        <li key={o.id}>
          <Link
            to={`/fournisseurs/commandes/${o.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2 py-4 hover:bg-surface"
          >
            <strong className="font-semibold text-[1.05rem]">{o.supplierName}</strong>
            <span className="text-right">
              <OrderBadge order={o} />
            </span>
            <span className="text-muted text-sm">
              N° {o.id}, {plural(o.itemCount, 'article')},{' '}
              {o.status === 'ordered' && o.expectedOn ? `attendue ${formatDay(o.expectedOn).toLowerCase()}` : formatDate(o.createdAt)}
            </span>
            <span className="text-right font-bold tabular-nums">{formatWhole(o.totalCents)} HTG</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function Book({ suppliers }: { suppliers: Supplier[] }) {
  if (!suppliers.length) return <Empty title="Aucun fournisseur">Ajoutez ceux chez qui vous achetez, avec leur numéro WhatsApp.</Empty>
  return (
    <ul className="mt-6">
      {suppliers.map((s) => (
        <li key={s.id}>
          <Link
            to={`/fournisseurs/carnet/${s.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2 py-4 hover:bg-surface"
          >
            <strong className="font-semibold text-[1.05rem]">{s.name}</strong>
            <span className="text-right">
              {s.archived ? <Badge tone="muted">Archivé</Badge> : s.openCount > 0 && <Badge tone="warning">{s.openCount} en route</Badge>}
            </span>
            <span className="text-muted text-sm">
              {s.phone ?? 'Sans numéro'}
              {s.note && `, ${s.note}`}
            </span>
            <span className="text-right text-muted text-sm tabular-nums">
              {s.boughtCents ? `${formatWhole(s.boughtCents)} HTG achetés` : 'Aucun achat'}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
