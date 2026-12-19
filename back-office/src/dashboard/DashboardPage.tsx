import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session'
import { formatAmount, formatQuantity, formatTime, formatWhole, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { dayBefore, PERIODS, type PeriodId, periodRange } from '../lib/period'
import { PaidOrStatus } from '../tickets/StatusBadge'
import { itemsSummary, useTickets } from '../tickets/tickets'
import { linkClass } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { ProductPhoto } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { StockGauge } from '../ui/StockGauge'
import { WithReceipt } from '../ui/WithReceipt'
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
    <WithReceipt
      label="Résumé de la période"
      narrow="after-header"
      receipt={data && <SummaryReceipt data={data} />}
      header={<PageHeader title={`Bonjour ${firstName ?? ''}`}>{data && <Situation alerts={data.stockAlerts} />}</PageHeader>}
    >
      <div className="mt-9 flex flex-col gap-11">
        <section>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-[1.35rem]">{TITLES[period]}</h2>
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
    </WithReceipt>
  )
}

const TITLES: Record<PeriodId, string> = {
  today: 'Ventes d’aujourd’hui',
  '7d': 'Ventes des 7 derniers jours',
  '30d': 'Ventes des 30 derniers jours',
}

/** What to do first, then how yesterday went: the two questions of someone opening the shop. */
function Situation({ alerts }: { alerts: Summary['stockAlerts'] }) {
  const day = dayBefore()
  const yesterday = useTickets(`from=${day}&to=${day}&limit=1`).data
  return (
    <>
      <strong>
        {alerts.length === 0 ? 'Rien à commander.' : `${plural(alerts.length, 'article')} ${alerts.length > 1 ? 'sont' : 'est'} à commander.`}
      </strong>{' '}
      {yesterday &&
        (yesterday.counts.sale === 0
          ? 'Hier, la boutique n’a rien vendu.'
          : `Hier, la boutique a fait ${plural(yesterday.counts.sale, 'vente')}, pour ${formatWhole(yesterday.netCents)} HTG.`)}
    </>
  )
}

const SHOWN = 4

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h2 className="mb-2 text-[1.35rem]">{title}</h2>
      {children}
    </section>
  )
}

function BestSellers({ products }: { products: Summary['topProducts'] }) {
  return (
    <Block title="Meilleures ventes">
      {products.length === 0 && <p className="text-muted">Aucune vente sur la période.</p>}
      <ol className="tabular-nums">
        {products.slice(0, SHOWN).map((p) => (
          <li key={p.productId} className="flex items-center gap-3 border-border border-b py-2.5">
            <ProductPhoto src={imageUrl(p.photoId)} size="thumb" />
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
        {alerts.slice(0, SHOWN).map((a) => (
          <li key={a.productId} className="flex items-center gap-3 py-2.5">
            <ProductPhoto src={imageUrl(a.photoId)} size="thumb" />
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
      {alerts.length > SHOWN && (
        <Link to="/articles?status=low" className={`${linkClass} mt-2 inline-block`}>
          Voir les {alerts.length} articles
        </Link>
      )}
    </Block>
  )
}

function LatestTickets({ from, to }: { from: string; to: string }) {
  const tickets = useTickets(`from=${from}&to=${to}&limit=4`)
  const rows = tickets.data?.tickets ?? []
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[1.35rem]">Derniers tickets</h2>
        <Link to="/tickets" className={linkClass}>
          Voir tous les tickets
        </Link>
      </div>
      {tickets.isError && <Alert className="mt-4">{tickets.error.message}</Alert>}
      {tickets.isSuccess && rows.length === 0 && <p className="mt-3 text-muted">Aucun ticket sur la période.</p>}
      <ul className="mt-2 tabular-nums">
        {rows.map((t) => (
          <li key={t.id}>
            <Link
              to={`/tickets/${t.id}`}
              className="grid grid-cols-[3.4rem_minmax(0,1fr)_auto] items-baseline gap-x-3 border-border border-b py-3.5 hover:bg-surface md:grid-cols-[4.4rem_minmax(0,1fr)_auto_7.5rem] md:gap-x-4"
            >
              <time dateTime={t.createdAt} className="text-muted">
                {formatTime(t.createdAt)}
              </time>
              <span>{itemsSummary(t.items)}</span>
              <span className="text-muted max-md:col-start-2 max-md:row-start-2 max-md:text-sm">
                <PaidOrStatus ticket={t} />
              </span>
              <span
                className={`text-right max-md:col-start-3 max-md:row-start-1 ${t.status === 'cancelled' ? 'font-medium text-muted line-through' : 'font-bold'}`}
              >
                {t.kind === 'refund' && '−'}
                {formatAmount(t.totalCents)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
