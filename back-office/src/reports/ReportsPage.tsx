import { useMutation } from '@tanstack/react-query'
import { ArrowDown, Download } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { download } from '../lib/api'
import { formatDay, formatQuantity, formatWhole, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { haitiDay, PERIODS, periodRange } from '../lib/period'
import { useOpenRestaurant } from '../settings/restaurant'
import { Button } from '../ui/Button'
import { Field, Filter, fieldClass } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { ProductPhoto } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { useFilters } from '../ui/useFilters'
import { type Cut, type Figures, type ReportRow, useSalesReport } from './reports'
import { ScopeFilters, scopeOf } from './ScopeFilters'

const CUTS: Array<{ id: Cut; label: string; head: string }> = [
  { id: 'item', label: 'Articles', head: 'Article' },
  { id: 'category', label: 'Catégories', head: 'Catégorie' },
  { id: 'employee', label: 'Vendeurs', head: 'Vendeur' },
  { id: 'customer', label: 'Clients', head: 'Client' },
  { id: 'payment', label: 'Paiements', head: 'Moyen de paiement' },
  { id: 'day', label: 'Jours', head: 'Jour' },
  { id: 'hour', label: 'Heures', head: 'Heure' },
  { id: 'service', label: 'Service', head: 'Service' },
  { id: 'store', label: 'Magasins', head: 'Magasin' },
  { id: 'discount', label: 'Remises', head: 'Remise' },
  { id: 'tax', label: 'Taxes', head: 'Taxe' },
  { id: 'option', label: 'Suppléments', head: 'Supplément' },
]
const DATE = /^\d{4}-\d{2}-\d{2}$/
const FIRST_ROWS = 50

/** The days asked for: a ready-made period, the month so far, or two dates chosen by hand. */
function usePeriod(params: URLSearchParams) {
  const period = params.get('period') ?? '30d'
  if (period === 'month') return { period, from: `${haitiDay().slice(0, 8)}01`, to: haitiDay() }
  const [from, to] = [params.get('from') ?? '', params.get('to') ?? '']
  if (period === 'custom' && DATE.test(from) && DATE.test(to)) return { period, from, to }
  const known = PERIODS.find((p) => p.id === period)?.id ?? '30d'
  return { period: known, ...periodRange(known) }
}

export function ReportsPage() {
  const { params, set } = useFilters()
  const me = useMe().data
  const { period, from, to } = usePeriod(params)
  const several = (me?.stores.length ?? 1) > 1
  const restaurant = useOpenRestaurant()
  const cuts = CUTS.filter((c) => (c.id !== 'store' || several) && (c.id !== 'service' || restaurant))
  const cut = cuts.find((c) => c.id === params.get('by')) ?? cuts[0]!
  const hours = /^\d{1,2}-\d{1,2}$/.test(params.get('hours') ?? '') ? (params.get('hours') ?? '') : ''
  const query = scopeOf(params)
  for (const [name, value] of Object.entries({ by: cut.id, from, to })) query.set(name, value)
  if (hours) {
    const [fromHour = '', toHour = ''] = hours.split('-')
    query.set('fromHour', fromHour)
    query.set('toHour', toHour)
  }
  const report = useSalesReport(query.toString())
  const csv = useMutation({ mutationFn: () => download(`/reports/sales.csv?${query}`) })
  const { data } = report
  const error = report.error ?? csv.error

  return (
    <section>
      <PageHeader
        title="Rapports"
        action={
          <Button pending={csv.isPending} disabled={!data?.rows.length} onClick={() => csv.mutate()}>
            <Download className="size-5" aria-hidden="true" />
            Exporter en CSV
          </Button>
        }
      >
        {data && <Sentence total={data.total} />}
      </PageHeader>

      <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter
          label="Période"
          value={period}
          onChange={(next) => set(next === 'custom' ? { period: next, from, to } : { period: next, from: '', to: '' })}
        >
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.long}
            </option>
          ))}
          <option value="month">Ce mois-ci</option>
          <option value="custom">Choisir les dates</option>
        </Filter>
        <HourFilter value={hours} onChange={(next) => set({ hours: next })} />
        <ScopeFilters params={params} set={set} />
        {period === 'custom' && (
          <div className="col-span-full grid max-w-md grid-cols-2 gap-3">
            <Field label="Du">
              <input type="date" max={to} value={from} onChange={(e) => e.target.value && set({ from: e.target.value })} className={fieldClass} />
            </Field>
            <Field label="Au">
              <input
                type="date"
                min={from}
                max={haitiDay()}
                value={to}
                onChange={(e) => e.target.value && set({ to: e.target.value })}
                className={fieldClass}
              />
            </Field>
          </div>
        )}
      </div>

      {error && <Alert className="mt-8">{error.message}</Alert>}
      {report.isPending && <Loading className="mt-8">Calcul du rapport…</Loading>}
      {data && <Balance total={data.total} />}
      <div className="mt-9">
        <Segmented legend="Découper par" options={cuts} value={cut.id} onChange={(by) => set({ by })} />
      </div>
      {data?.rows.length === 0 && <Nothing cut={cut.id} />}
      {data && data.rows.length > 0 && <Table key={cut.id} cut={cut} rows={data.rows} />}
    </section>
  )
}

const HOURS = [
  { value: '', label: 'Toute la journée' },
  { value: '6-12', label: 'Matin, 6 h à 12 h' },
  { value: '12-18', label: 'Après-midi, 12 h à 18 h' },
  { value: '18-24', label: 'Soir, 18 h à 24 h' },
]
const DAY = Array.from({ length: 25 }, (_, hour) => hour)

/** Ready-made parts of the day, or two hours. The end may be before the start: a bar's evening goes over midnight. */
function HourFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const custom = !HOURS.some((h) => h.value === value)
  const [from = '', to = ''] = value.split('-')
  const pick = (next: { from?: string; to?: string }) => {
    const [a, b] = [next.from ?? from, next.to ?? to]
    onChange(a === b ? `${a}-${Number(a) + 1}` : `${a}-${b}`)
  }
  return (
    <>
      <Filter label="Moment de la journée" value={custom ? 'custom' : value} onChange={(next) => onChange(next === 'custom' ? '8-17' : next)}>
        {HOURS.map((h) => (
          <option key={h.value} value={h.value}>
            {h.label}
          </option>
        ))}
        <option value="custom">Choisir les heures</option>
      </Filter>
      {custom && (
        <div className="order-last col-span-full grid max-w-md grid-cols-2 gap-3">
          <Field label="De">
            <select value={from} onChange={(e) => pick({ from: e.target.value })} className={fieldClass}>
              {DAY.slice(0, -1).map((h) => (
                <option key={h} value={h}>
                  {h} h
                </option>
              ))}
            </select>
          </Field>
          <Field label="À">
            <select value={to} onChange={(e) => pick({ to: e.target.value })} className={fieldClass}>
              {DAY.slice(1).map((h) => (
                <option key={h} value={h}>
                  {h} h
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
    </>
  )
}

function Sentence({ total }: { total: Figures }) {
  if (!total.saleCount) return 'Aucune vente sur cette période.'
  return (
    <>
      <strong>
        {plural(total.saleCount, 'vente')} pour {formatWhole(total.netCents)} HTG,
      </strong>{' '}
      remboursements déduits. Panier moyen : {formatWhole(total.netCents / total.saleCount)} HTG.
      {total.discountCents > 0 && ` Remises données : ${formatWhole(total.discountCents)} HTG.`}
    </>
  )
}

/** Where the money of the sales goes: the goods, what is earned, and what nobody can say. One bar, one hundred percent. */
function Balance({ total: t }: { total: Figures }) {
  if (t.netCents <= 0) return null
  const loss = t.profitCents < 0
  const parts = [
    { label: 'Coût des articles', cents: t.costCents, color: 'bg-tint', show: t.costCents > 0 },
    { label: loss ? 'Perte' : 'Bénéfice', cents: t.profitCents, color: loss ? 'bg-danger-strong' : 'bg-bar', show: t.profitCents !== 0 },
    { label: 'Sans coût connu', cents: t.uncostedCents, color: 'bg-border', show: t.uncostedCents > 0 },
  ].filter((p) => p.show)
  const whole = parts.reduce((sum, p) => sum + Math.abs(p.cents), 0)
  return (
    <section aria-label="Où va l’argent des ventes" className="mt-8">
      <div aria-hidden="true" className="flex h-5 gap-1 overflow-hidden rounded-full">
        {parts.map((p) => (
          <span key={p.label} className={p.color} style={{ width: `${(Math.abs(p.cents) / whole) * 100}%` }} />
        ))}
      </div>
      <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-4">
        {parts.map((p) => (
          <div key={p.label}>
            <dt className="flex items-center gap-2 text-muted">
              <span aria-hidden="true" className={`size-3 rounded-full ${p.color}`} />
              {p.label}
            </dt>
            <dd className="font-display font-extrabold text-[1.6rem] leading-tight tabular-nums">{formatWhole(Math.abs(p.cents))} HTG</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

const NOTHING: Partial<Record<Cut, [title: string, help: string]>> = {
  discount: ['Aucune remise', 'Personne n’a donné de remise avec ces filtres.'],
  tax: ['Aucune taxe', 'Les taxes se créent dans les réglages, puis se comptent à chaque vente.'],
  option: ['Aucun supplément', 'Les suppléments se créent dans les articles. Ceux que les clients choisissent apparaîtront ici.'],
}
function Nothing({ cut }: { cut: Cut }) {
  const [title, help] = NOTHING[cut] ?? ['Aucune vente', 'Rien n’a été vendu avec ces filtres. Essayez une période plus longue.']
  return <Empty title={title}>{help}</Empty>
}

type SortKey = 'baseCents' | 'netCents' | 'profitCents' | 'saleCount' | 'quantity' | 'commissionCents'
/** These say what was given, collected or added: money beside the sales, so they have no profit. */
const SIDES: Partial<Record<Cut, string>> = { payment: 'Encaissé', discount: 'Donné', tax: 'Taxe', option: 'Avant remise' }
const label = (cut: Cut, name: string) => (cut === 'day' ? formatDay(name) : cut === 'hour' ? `${name} h` : name)

function Table({ cut, rows }: { cut: (typeof CUTS)[number]; rows: ReportRow[] }) {
  const [sort, setSort] = useState<SortKey | null>(null) // null: as the API sorted them, best first or in the order of time
  const [all, setAll] = useState(false)
  const sorted = sort ? rows.toSorted((a, b) => (b[sort] ?? 0) - (a[sort] ?? 0)) : rows
  const best = Math.max(1, ...rows.map((r) => r.netCents))
  const columns: Array<{ key: SortKey; head: string; narrow?: boolean }> = [
    ...(cut.id === 'item' || cut.id === 'option'
      ? [{ key: 'quantity' as const, head: 'Quantité' }]
      : [{ key: 'saleCount' as const, head: 'Ventes' }]),
    ...(cut.id === 'tax' ? [{ key: 'baseCents' as const, head: 'Ventes hors taxe' }] : []),
    { key: 'netCents', head: SIDES[cut.id] ?? 'Total', narrow: true },
    ...(cut.id in SIDES ? [] : [{ key: 'profitCents' as const, head: 'Bénéfice', narrow: true }]),
    ...(cut.id === 'employee' ? [{ key: 'commissionCents' as const, head: 'Commission' }] : []),
  ]
  const text = (row: ReportRow, key: SortKey) => {
    if (key === 'saleCount') return formatWhole(row.saleCount * 100)
    if (key === 'quantity') return `${formatQuantity(row.quantity ?? 0)}${row.soldBy === 'weight' ? ' kg' : ''}`
    return formatWhole(row[key] ?? 0)
  }
  return (
    <>
      <table className="mt-6 w-full text-left tabular-nums">
        <thead>
          <tr className="border-text border-b-2">
            <th scope="col" className="pb-2.5 font-bold">
              {cut.head}
            </th>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={sort === c.key ? 'descending' : undefined}
                className={`pb-2.5 pl-4 text-right ${c.narrow ? '' : 'max-sm:hidden'}`}
              >
                <button
                  type="button"
                  onClick={() => setSort(sort === c.key ? null : c.key)}
                  className="inline-flex items-center gap-1 font-bold hover:underline"
                >
                  {sort === c.key && <ArrowDown className="size-4" aria-hidden="true" />}
                  {c.head}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, all ? undefined : FIRST_ROWS).map((r) => (
            <tr key={r.key ?? 'none'} className="border-border border-b">
              <th scope="row" className="w-full py-3 font-normal">
                <span className="flex items-center gap-3">
                  {cut.id === 'item' && <ProductPhoto src={imageUrl(r.photoId ?? null)} size="thumb" />}
                  <span className="min-w-0 flex-1">
                    {label(cut.id, r.name)}
                    <span className="mt-1.5 block h-1.5 max-w-md rounded-full bg-border" aria-hidden="true">
                      <span className="block h-full rounded-full bg-bar" style={{ width: `${Math.max(0, (r.netCents / best) * 100)}%` }} />
                    </span>
                  </span>
                </span>
              </th>
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`whitespace-nowrap py-3 pl-4 text-right ${c.narrow ? '' : 'max-sm:hidden'} ${c.key === 'netCents' ? 'font-bold' : ''} ${
                    c.key === 'profitCents' && (r.profitCents ?? 0) < 0 ? 'font-semibold text-danger' : ''
                  }`}
                >
                  {text(r, c.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!all && rows.length > FIRST_ROWS && (
        <Button className="mt-5" onClick={() => setAll(true)}>
          Voir les {rows.length} lignes
        </Button>
      )}
    </>
  )
}
