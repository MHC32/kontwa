import { Download, Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { formatDateTime, formatHtg } from '../lib/format'
import { PERIODS, periodRange } from '../lib/period'
import { StatusBadge } from './StatusBadge'
import { type TicketRow, useEmployees, usePaymentMethods, useTickets } from './tickets'

const FILTERS = ['type', 'employeeId', 'methodId'] as const

/** The filters live in the address: the Back button and a shared link find the same list again. */
export function TicketsPage() {
  const [params, setParams] = useSearchParams()
  const employees = useEmployees()
  const methods = usePaymentMethods()

  const search = params.get('search') ?? ''
  const period = PERIODS.find((p) => p.id === params.get('period'))?.id ?? '7d'
  const query = new URLSearchParams()
  // A code is searched in all the store's history: a customer may come back with an old receipt.
  if (search) query.set('search', search)
  else {
    const { from, to } = periodRange(period)
    query.set('from', from)
    query.set('to', to)
  }
  for (const name of FILTERS) {
    const value = params.get(name)
    if (value) query.set(name, value)
  }
  const filters = query.toString()
  const tickets = useTickets(filters)
  const rows = tickets.data?.pages.flatMap((page) => page.tickets) ?? []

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
      <h1 className="font-semibold text-3xl">Tickets</h1>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
        <search className="w-full sm:w-80">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              set('search', String(new FormData(event.currentTarget).get('search')).trim())
            }}
            className="relative"
          >
            <Search className="absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input
              key={search}
              type="search"
              name="search"
              defaultValue={search}
              maxLength={40}
              aria-label="Rechercher un code de ticket"
              placeholder="Code du ticket, puis Entrée"
              className="w-full rounded-lg border border-border bg-surface py-3 pr-4 pl-12 text-sm outline-none focus:border-primary"
            />
          </form>
        </search>
        {!search && (
          <a
            href={`/api/store/tickets.csv?${filters}`}
            download
            className="flex items-center gap-2 rounded-lg border border-border px-4 py-3 font-medium text-sm hover:border-primary"
          >
            <Download className="size-5" aria-hidden="true" />
            Exporter en CSV
          </a>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Filter label="Période" value={search ? '' : period} onChange={(v) => set('period', v)} disabled={search !== ''}>
          {search && <option value="">Tout l’historique</option>}
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Filter>
        <Filter label="Type" value={params.get('type') ?? ''} onChange={(v) => set('type', v)}>
          <option value="">Tous</option>
          <option value="sale">Ventes</option>
          <option value="refund">Remboursements</option>
          <option value="cancelled">Annulées</option>
        </Filter>
        <Filter label="Vendeur" value={params.get('employeeId') ?? ''} onChange={(v) => set('employeeId', v)}>
          <option value="">Tous</option>
          {employees.data?.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.fullName}
            </option>
          ))}
        </Filter>
        <Filter label="Paiement" value={params.get('methodId') ?? ''} onChange={(v) => set('methodId', v)}>
          <option value="">Tous</option>
          {methods.data?.paymentMethods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Filter>
      </div>

      <div className="mt-8">
        {tickets.isPending ? (
          <p role="status" className="text-muted">
            Chargement des tickets…
          </p>
        ) : rows.length === 0 && !tickets.isError ? (
          <p className="rounded-2xl border border-border border-dashed px-6 py-14 text-center text-muted">
            {search ? `Aucun ticket ne correspond à « ${search} ».` : 'Aucun ticket avec ces filtres sur la période.'}
          </p>
        ) : (
          rows.length > 0 && <TicketsTable rows={rows} />
        )}
        {tickets.isError && (
          <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-4 text-danger">
            {tickets.error.message}
          </p>
        )}
        {tickets.hasNextPage && (
          <button
            type="button"
            onClick={() => tickets.fetchNextPage()}
            disabled={tickets.isFetchingNextPage}
            className="mx-auto mt-6 block rounded-lg border border-border px-5 py-2.5 font-medium text-sm hover:border-primary disabled:opacity-50"
          >
            {tickets.isFetchingNextPage ? 'Chargement…' : 'Afficher plus'}
          </button>
        )}
      </div>
    </section>
  )
}

/** A table on large screens; on a phone each ticket folds into two lines instead of scrolling sideways. */
function TicketsTable({ rows }: { rows: TicketRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="max-md:sr-only">
        <tr className="border-border border-b">
          {['Ticket', 'Date', 'Paiement', 'Montant', 'Statut'].map((title) => (
            <th key={title} scope="col" className="px-3 pb-4 font-medium">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.id} className="border-border border-b hover:bg-surface-muted max-md:grid max-md:grid-cols-[1fr_auto] max-md:py-2">
            <td className="px-3 py-2 md:py-4">
              <Link to={`/tickets/${t.id}`} className="font-medium text-primary hover:underline">
                {t.code}
              </Link>
              <span className="block text-muted text-xs">{t.employeeName}</span>
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-muted max-md:order-3">{formatDateTime(t.createdAt)}</td>
            <td className="px-3 py-2 text-muted max-md:hidden">{t.methods.join(' + ') || '—'}</td>
            <td
              className={`whitespace-nowrap px-3 py-2 font-semibold max-md:text-right ${t.status === 'cancelled' ? 'text-muted line-through' : ''}`}
            >
              {t.kind === 'refund' && '−'}
              {formatHtg(t.totalCents)}
            </td>
            <td className="px-3 py-2 max-md:order-4 max-md:text-right">
              <StatusBadge ticket={t} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type FilterProps = { label: string; value: string; onChange: (value: string) => void; disabled?: boolean; children: ReactNode }

function Filter({ label, value, onChange, disabled, children }: FilterProps) {
  return (
    <label className="block text-muted text-sm">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className="mt-2 block w-full rounded-lg border border-border bg-surface px-3 py-3 text-text outline-none focus:border-primary disabled:opacity-60"
      >
        {children}
      </select>
    </label>
  )
}
