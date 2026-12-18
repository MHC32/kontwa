import { AlertTriangle, ArrowDownRight, ArrowUpRight, Banknote, CreditCard, RotateCcw, Smartphone, Wallet } from 'lucide-react'
import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatHtg } from '../lib/format'
import { PERIODS, type PeriodId, percentChange, periodRange } from '../lib/period'
import { type Summary, useSummary } from './summary'

const shortDay = new Intl.DateTimeFormat('fr-HT', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const compact = new Intl.NumberFormat('fr-HT', { notation: 'compact', maximumFractionDigits: 1 })
const pointLabel = (granularity: 'hour' | 'day', label: string) =>
  granularity === 'hour' ? `${Number(label)} h` : shortDay.format(new Date(`${label}T00:00:00Z`))

export function DashboardPage() {
  const [period, setPeriod] = useState<PeriodId>('7d')
  const { from, to } = periodRange(period)
  const summary = useSummary(from, to)

  return (
    <section className="flex flex-col gap-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-semibold text-3xl">Tableau de bord</h1>
        <fieldset className="flex rounded-full border border-border p-1">
          <legend className="sr-only">Période</legend>
          {PERIODS.map((p) => (
            <label
              key={p.id}
              className={`cursor-pointer rounded-full px-4 py-1.5 font-medium text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-primary ${
                period === p.id ? 'bg-primary text-white' : 'text-muted hover:text-text'
              }`}
            >
              <input type="radio" name="period" value={p.id} checked={period === p.id} onChange={() => setPeriod(p.id)} className="sr-only" />
              {p.label}
            </label>
          ))}
        </fieldset>
      </header>

      {summary.isError ? (
        <p role="alert" className="rounded-xl bg-danger-soft p-4 text-danger">
          {summary.error.message}
        </p>
      ) : !summary.data ? (
        <p role="status" className="text-muted">
          Chargement des chiffres…
        </p>
      ) : (
        <Figures data={summary.data} />
      )}
    </section>
  )
}

function Figures({ data }: { data: Summary }) {
  const { current, previous } = data
  // Margin on the sales whose cost is known: dividing by all sales would understate it.
  const costedNet = current.netCents - current.uncostedCents
  const margin = costedNet > 0 ? Math.round((current.profitCents / costedNet) * 100) : null

  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-8">
        <div className="grid gap-6 rounded-2xl bg-primary p-7 text-white sm:grid-cols-3">
          <Headline label="Ventes nettes" value={current.netCents} before={previous.netCents} />
          <Headline
            label={margin === null ? 'Bénéfice brut' : `Bénéfice brut · marge ${margin} %`}
            value={current.profitCents}
            before={previous.profitCents}
            note={current.uncostedCents > 0 ? `Hors ${formatHtg(current.uncostedCents)} d’articles sans prix d’achat` : undefined}
          />
          <Headline
            label={`Panier moyen · ${current.saleCount} ticket${current.saleCount > 1 ? 's' : ''}`}
            value={current.averageSaleCents}
            before={previous.averageSaleCents}
          />
        </div>

        <PaymentTiles data={data} />

        <div className="rounded-2xl border border-border p-6">
          <h2 className="font-semibold text-xl">Ventes {data.series.granularity === 'hour' ? 'par heure' : 'par jour'}</h2>
          <SalesChart series={data.series} />
        </div>
      </div>

      <aside className="flex flex-col gap-8">
        <Panel title="Meilleures ventes">
          {data.topProducts.length === 0 ? (
            <p className="text-muted text-sm">Aucune vente sur la période.</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {data.topProducts.map((p, rank) => (
                <li key={p.productId} className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary text-sm">
                    {rank + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="text-muted text-xs">{p.quantity.toLocaleString('fr-HT')} vendu(s)</span>
                  </span>
                  <span className="font-semibold text-sm">{formatHtg(p.netCents)}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Alertes de stock">
          {data.stockAlerts.length === 0 ? (
            <p className="text-muted text-sm">Tous les articles suivis sont au-dessus de leur seuil.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.stockAlerts.map((a) => (
                <li key={a.productId} className="flex items-center gap-3">
                  <AlertTriangle className={`size-5 shrink-0 ${a.stock <= 0 ? 'text-danger' : 'text-warning'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{a.name}</span>
                  <span
                    className={`rounded-md px-2 py-1 font-semibold text-xs ${a.stock <= 0 ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}
                  >
                    {a.stock.toLocaleString('fr-HT')}
                    {a.lowStockAt !== null && ` / ${a.lowStockAt.toLocaleString('fr-HT')}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </aside>
    </div>
  )
}

function Headline({ label, value, before, note }: { label: string; value: number; before: number; note?: string }) {
  const change = percentChange(value, before)
  return (
    <div>
      <p className="text-sm text-white/75">{label}</p>
      <p className="mt-1.5 font-semibold text-2xl">{formatHtg(value)}</p>
      {change !== null && (
        <p className="mt-1.5 flex items-center gap-1 text-sm text-white/85">
          {change >= 0 ? <ArrowUpRight className="size-4" aria-hidden="true" /> : <ArrowDownRight className="size-4" aria-hidden="true" />}
          {change > 0 ? '+' : ''}
          {change} % vs période précédente
        </p>
      )}
      {note && <p className="mt-1 text-white/70 text-xs">{note}</p>}
    </div>
  )
}

const KIND_TILE = {
  cash: { icon: Banknote, color: 'bg-tile-teal' },
  card: { icon: CreditCard, color: 'bg-tile-violet' },
  mobile: { icon: Smartphone, color: 'bg-tile-pink' },
  other: { icon: Wallet, color: 'bg-tile-violet' },
} as const

function PaymentTiles({ data }: { data: Summary }) {
  return (
    <div>
      <h2 className="mb-4 font-semibold text-xl">Encaissements</h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        {data.payments.map((p) => {
          const { icon: Icon, color } = KIND_TILE[p.kind]
          return (
            <Tile
              key={p.methodId}
              color={color}
              icon={<Icon className="size-4" />}
              label={p.name}
              value={p.amountCents}
              detail={`${p.count} vente(s)`}
            />
          )
        })}
        <Tile
          color="bg-tile-yellow"
          icon={<RotateCcw className="size-4" />}
          label="Remboursements"
          value={data.current.refundedCents}
          detail={`${data.current.refundCount} remboursement(s) · ${data.current.cancelledCount} annulé(s)`}
        />
      </ul>
    </div>
  )
}

function Tile({ color, icon, label, value, detail }: { color: string; icon: React.ReactNode; label: string; value: number; detail: string }) {
  return (
    <li className={`min-w-0 rounded-2xl p-5 text-white ${color}`}>
      <p className="flex items-center gap-2 font-medium text-sm">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white/25" aria-hidden="true">
          {icon}
        </span>
        {label}
      </p>
      <p className="mt-3 font-semibold text-xl">{formatHtg(value)}</p>
      <p className="mt-1 text-white/85 text-xs">{detail}</p>
    </li>
  )
}

function SalesChart({ series }: { series: Summary['series'] }) {
  const points = series.points.map((p) => ({ label: pointLabel(series.granularity, p.label), htg: p.netCents / 100 }))
  const total = series.points.reduce((sum, p) => sum + p.netCents, 0)
  return (
    <figure className="mt-4">
      <div className="h-72" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 10, right: 0, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} minTickGap={16} />
            <YAxis
              orientation="right"
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              tickFormatter={(v: number) => compact.format(v)}
              width={44}
            />
            <Tooltip
              formatter={(v) => [formatHtg(Number(v) * 100), 'Ventes nettes']}
              contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, color: 'var(--text)' }}
            />
            <Area type="monotone" dataKey="htg" stroke="var(--primary)" strokeWidth={2.5} fill="url(#sales-fill)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {/* The chart is drawn for the eyes; screen readers get the figure in words. */}
      <figcaption className="sr-only">
        {formatHtg(total)} de ventes nettes sur {series.points.length} {series.granularity === 'hour' ? 'heures' : 'jours'}.
      </figcaption>
    </figure>
  )
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface-muted p-6">
      <h2 className="mb-5 font-semibold text-xl">{title}</h2>
      {children}
    </div>
  )
}
