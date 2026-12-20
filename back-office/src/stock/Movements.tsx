import { useMutation } from '@tanstack/react-query'
import { Download, X } from 'lucide-react'
import { useRef } from 'react'
import { Link } from 'react-router'
import { download } from '../lib/api'
import { formatDay, formatQuantity, formatTime } from '../lib/format'
import { imageUrl } from '../lib/image'
import { PERIODS, periodRange } from '../lib/period'
import { Button, linkClass } from '../ui/Button'
import { Filter } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { Pagination } from '../ui/Pagination'
import { ProductPhoto } from '../ui/pictures'
import { useExistingPage, useFilters } from '../ui/useFilters'
import { type Movement, REASON_WORDS, useMovements } from './stock'

const PAGE_SIZE = 30

/** The journal: one line for each time a stock changed. Nothing here can be edited, only explained. */
export function Movements() {
  const filters = useFilters()
  const { params, set, page } = filters
  const top = useRef<HTMLDivElement>(null)
  const period = PERIODS.find((p) => p.id === params.get('period'))?.id
  const chosen = new URLSearchParams(period && periodRange(period))
  for (const name of ['productId', 'reason']) {
    const value = params.get(name)
    if (value) chosen.set(name, value)
  }
  const query = new URLSearchParams([...chosen, ['page', String(page)], ['limit', String(PAGE_SIZE)]])
  const csv = useMutation({ mutationFn: () => download(`/stock/movements.csv?${chosen}`) })
  const { data, error, isPending } = useMovements(query.toString())
  useExistingPage(filters, data?.movements.length, data?.total)
  const days = [...new Set(data?.movements.map((m) => m.day))]
  return (
    <div ref={top} className="scroll-mt-4">
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Filter label="Période" value={period ?? ''} onChange={(next) => set({ period: next })} className="sm:w-56!">
          <option value="">Depuis le début</option>
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.long}
            </option>
          ))}
        </Filter>
        <Filter label="Raison" value={params.get('reason') ?? ''} onChange={(reason) => set({ reason })} className="sm:w-64!">
          <option value="">Toutes les raisons</option>
          <option value="sale">Ventes</option>
          <option value="refund">Remboursements et annulations</option>
          <option value="receipt">Livraisons</option>
          <option value="loss">Pertes et casse</option>
          <option value="count">Inventaires</option>
          <option value="production">Production</option>
          <option value="transfer">Transferts</option>
        </Filter>
        <Button pending={csv.isPending} disabled={!data?.total} onClick={() => csv.mutate()}>
          <Download className="size-5" aria-hidden="true" />
          Exporter en CSV
        </Button>
        {params.get('productId') && (
          <Button onClick={() => set({ productId: '' })} aria-label="Retirer le filtre de l’article">
            {data?.productName ?? 'Article'}
            <X className="size-5" aria-hidden="true" />
          </Button>
        )}
      </div>
      {csv.error && <Alert className="mt-4">{csv.error.message}</Alert>}
      {isPending && <Loading className="mt-8">Chargement des mouvements…</Loading>}
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {data?.total === 0 && <Empty title="Aucun mouvement">Chaque vente, livraison ou perte laissera une ligne ici.</Empty>}
      {days.map((day) => (
        <section key={day} className="mt-8">
          <h2 className="border-text border-b-2 pb-2.5 text-[1.15rem] md:text-[1.35rem]">{formatDay(day)}</h2>
          <ul>
            {data?.movements
              .filter((m) => m.day === day)
              .map((m) => (
                <Row key={m.id} move={m} />
              ))}
          </ul>
        </section>
      ))}
      <Pagination
        page={page}
        size={PAGE_SIZE}
        total={data?.total ?? 0}
        unit="mouvements"
        onChange={(next) => {
          set({ page: next === 1 ? '' : String(next) })
          top.current?.scrollIntoView?.()
        }}
      />
    </div>
  )
}

function Row({ move: m }: { move: Movement }) {
  const unit = m.soldBy === 'weight' ? ' kg' : ''
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 border-border border-b py-3 leading-snug md:grid-cols-[3.2rem_auto_minmax(0,1fr)_auto] md:px-2">
      <time dateTime={m.createdAt} className="text-muted tabular-nums max-md:hidden">
        {formatTime(m.createdAt)}
      </time>
      <ProductPhoto src={imageUrl(m.photoId)} size="thumb" />
      <div className="min-w-0">
        <strong className="font-semibold">{m.name}</strong>
        <p className="text-muted text-sm">
          <Cause move={m} />
          {m.employeeName && `, ${m.employeeName}`}
          <span className="md:hidden">, {formatTime(m.createdAt)}</span>
        </p>
        {m.note && <p className="text-sm">« {m.note} »</p>}
      </div>
      <p className="text-right tabular-nums">
        <strong className={`block font-display text-[1.2rem] ${m.quantity > 0 ? 'text-success' : ''}`}>
          {m.quantity > 0 && '+'}
          {formatQuantity(m.quantity)}
          {unit}
        </strong>
        <span className="text-muted text-sm">
          reste {formatQuantity(m.stockAfter)}
          {unit}
        </span>
      </p>
    </li>
  )
}

/** The reason, linked to what explains it. */
function Cause({ move: m }: { move: Movement }) {
  const word = REASON_WORDS[m.reason]
  const to = m.ticketId
    ? `/tickets/${m.ticketId}`
    : m.transferId
      ? `/stock/transferts/${m.transferId}`
      : m.countId
        ? `/stock/inventaires/${m.countId}`
        : m.orderId
          ? `/fournisseurs/commandes/${m.orderId}`
          : null
  const other = m.otherStore && (m.reason === 'transfer_in' ? ` de ${m.otherStore}` : ` vers ${m.otherStore}`)
  return (
    <>
      {to ? (
        <Link to={to} className={linkClass}>
          {word}
        </Link>
      ) : (
        word
      )}
      {other}
      {m.supplierName && ` de ${m.supplierName}`}
    </>
  )
}
