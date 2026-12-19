import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session'
import { formatQuantity, formatTime, formatWhole, plural } from '../lib/format'
import { PERIODS, type PeriodId, periodRange } from '../lib/period'
import { StatusBadge } from '../tickets/StatusBadge'
import { useTickets } from '../tickets/tickets'
import { linkClass } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { ProductPhoto } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { StockGauge } from '../ui/StockGauge'
import { SalesChart } from './SalesChart'
import { SummaryReceipt } from './SummaryReceipt'
import { type Summary, useSummary } from './summary'

export function DashboardPage() {
  const [period, setPeriod] = useState<PeriodId>('7d')
  const { from, to } = periodRange(period)
  const summary = useSummary(from, to)
  const firstName = useMe().data?.fullName.split(' ')[0]
  const { data } = summary

  return (
    // In the HTML: greeting, receipt, then the rest, which is the order a phone shows. Wide screens put the receipt on the right.
    <div className="min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1fr)_21rem] min-[1100px]:grid-rows-[auto_1fr] min-[1100px]:gap-x-12">
      <header>
        <h1 className="text-[clamp(2rem,3.3vw,2.9rem)] leading-[1.1]">Bonjour {firstName}</h1>
        {data && (
          <p className="mt-2.5 text-[17px] text-muted">
            <StockSentence alerts={data.stockAlerts} />
          </p>
        )}
      </header>

      {data && (
        <aside
          aria-label="Résumé de la période"
          className="mx-auto mt-6 w-full max-w-md min-[1100px]:sticky min-[1100px]:top-0 min-[1100px]:row-span-2 min-[1100px]:-mt-9 min-[1100px]:self-start"
        >
          <SummaryReceipt data={data} />
        </aside>
      )}

      <div className="mt-8 flex min-w-0 flex-col gap-11">
        <section>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-[22px]">Ventes {data?.series.granularity === 'hour' ? 'par heure' : 'par jour'}</h2>
            <Segmented<PeriodId> legend="Période" options={PERIODS} value={period} onChange={setPeriod} />
          </div>
          {summary.isError && <Alert className="mt-5">{summary.error.message}</Alert>}
          {summary.isPending && <Loading className="mt-5">Chargement des chiffres…</Loading>}
          {data && <SalesChart series={data.series} />}
        </section>

        {data && (
          <div className="grid gap-x-10 gap-y-9 sm:grid-cols-2">
            <BestSellers products={data.topProducts} />
            <ToOrder alerts={data.stockAlerts} />
          </div>
        )}
        <LatestTickets from={from} to={to} />
      </div>
    </div>
  )
}

function StockSentence({ alerts }: { alerts: Summary['stockAlerts'] }) {
  if (alerts.length === 0) return 'Rien à commander : tous les articles suivis sont au-dessus de leur seuil.'
  return (
    <>
      <strong className="text-text">
        {plural(alerts.length, 'article')} {alerts.length > 1 ? 'sont' : 'est'} à commander.
      </strong>{' '}
      Voici comment se porte la boutique.
    </>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h2 className="mb-2 text-[22px]">{title}</h2>
      {children}
    </section>
  )
}

// The API has no photos yet: the box keeps their place.
const NO_PHOTO = null

function BestSellers({ products }: { products: Summary['topProducts'] }) {
  return (
    <Block title="Meilleures ventes">
      {products.length === 0 && <p className="text-muted">Aucune vente sur la période.</p>}
      <ol className="tabular-nums">
        {products.map((p) => (
          <li key={p.productId} className="flex items-center gap-3 border-border border-b py-2.5">
            <ProductPhoto src={NO_PHOTO} size="thumb" />
            <span className="min-w-0 flex-1">
              <Link to={`/articles/${p.productId}`} className="block truncate hover:underline">
                {p.name}
              </Link>
              <span className="text-muted text-sm">
                {formatQuantity(p.quantity)} vendu{p.quantity > 1 ? 's' : ''}
              </span>
            </span>
            <span className="whitespace-nowrap font-bold">{formatWhole(p.netCents)} HTG</span>
          </li>
        ))}
      </ol>
    </Block>
  )
}

function ToOrder({ alerts }: { alerts: Summary['stockAlerts'] }) {
  return (
    <Block title="À commander">
      {alerts.length === 0 && <p className="text-muted">Rien pour le moment.</p>}
      <ul className="tabular-nums">
        {alerts.map((a) => (
          <li key={a.productId} className="flex items-center gap-3 py-2.5">
            <ProductPhoto src={NO_PHOTO} size="thumb" />
            <div className="min-w-0 flex-1">
              <p className="mb-2 flex justify-between gap-3">
                <Link to={`/articles/${a.productId}`} className="truncate font-bold hover:underline">
                  {a.name}
                </Link>
                <span className="whitespace-nowrap">reste {formatQuantity(a.stock)}</span>
              </p>
              <StockGauge stock={a.stock} lowStockAt={a.lowStockAt} />
              {a.lowStockAt !== null && <p className="mt-1.5 text-muted text-sm">Seuil d’alerte : {formatQuantity(a.lowStockAt)}</p>}
            </div>
          </li>
        ))}
      </ul>
    </Block>
  )
}

function LatestTickets({ from, to }: { from: string; to: string }) {
  const tickets = useTickets(`from=${from}&to=${to}&limit=4`)
  const rows = tickets.data?.pages[0]?.tickets ?? []
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[22px]">Derniers tickets</h2>
        <Link to="/tickets" className={linkClass}>
          Voir tous les tickets
        </Link>
      </div>
      {tickets.isError && <Alert className="mt-4">{tickets.error.message}</Alert>}
      {tickets.isSuccess && rows.length === 0 && <p className="mt-3 text-muted">Aucun ticket sur la période.</p>}
      <ul className="mt-2 tabular-nums">
        {rows.map((t) => (
          <li key={t.id} className="flex items-center gap-4 border-border border-b py-3">
            <time dateTime={t.createdAt} className="w-12 text-muted">
              {formatTime(t.createdAt)}
            </time>
            <span className="min-w-0 flex-1">
              <Link to={`/tickets/${t.id}`} className="font-semibold hover:underline">
                {t.code}
              </Link>
              <span className="block truncate text-muted text-sm">
                {t.employeeName}, {t.methods.join(' + ')}
              </span>
            </span>
            {(t.status === 'cancelled' || t.kind === 'refund' || t.refundedCents > 0) && <StatusBadge ticket={t} />}
            <span className={`w-24 text-right font-bold ${t.status === 'cancelled' ? 'text-muted line-through' : ''}`}>
              {formatWhole(t.totalCents)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
