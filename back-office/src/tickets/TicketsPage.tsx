import { useMutation } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useRef } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useEmployees } from '../employees/employees'
import { download } from '../lib/api'
import { formatAmount, formatDay, formatTime, formatWhole, plural } from '../lib/format'
import { PERIODS, periodRange } from '../lib/period'
import { useStoreMethods } from '../settings/settings'
import { Button } from '../ui/Button'
import { Filter, SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { Segmented } from '../ui/Segmented'
import { Sheet } from '../ui/Sheet'
import { useExistingPage, useFilters } from '../ui/useFilters'
import { useWide } from '../ui/useWide'
import { WithReceipt } from '../ui/WithReceipt'
import { PaidOrStatus } from './StatusBadge'
import { TicketReceipt } from './TicketReceipt'
import { itemsSummary, type TicketList, type TicketRow, type TicketType, typeOf, useTickets } from './tickets'

const PAGE_SIZE = 20

/** The list, and the receipt of the chosen ticket: beside it when there is room, in a sheet over it on a phone. */
export function TicketsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const wide = useWide()
  const filters = useFilters()
  const { params, set, page } = filters
  const employees = useEmployees()
  const methods = useStoreMethods()
  const list = useRef<HTMLDivElement>(null)

  const search = params.get('search') ?? ''
  const type = params.get('type') ?? ''
  const everything = params.get('period') === 'all'
  const period = PERIODS.find((p) => p.id === params.get('period'))?.id ?? '7d'
  const query = new URLSearchParams(everything ? {} : periodRange(period))
  for (const name of ['search', 'type', 'employeeId', 'methodId']) {
    const value = params.get(name)
    if (value) query.set(name, value)
  }
  const exported = query.toString()
  const csv = useMutation({ mutationFn: () => download(`/store/tickets.csv?${exported}`) })
  query.set('page', String(page))
  query.set('limit', String(PAGE_SIZE))
  const tickets = useTickets(query.toString())
  const { data } = tickets
  useExistingPage(filters, data?.tickets.length, data?.total)

  const open = (ticketId: number | null) =>
    navigate({ pathname: ticketId ? `/tickets/${ticketId}` : '/tickets', search: params.toString() }, { replace: true })
  // On a large screen a receipt always hangs there: the latest ticket until another is chosen.
  const shown = id ?? (wide ? data?.tickets[0]?.id.toString() : undefined)

  return (
    <WithReceipt
      label="Reçu du ticket choisi"
      narrow="hidden"
      receipt={wide && shown && <TicketReceipt id={shown} onRefunded={open} />}
      header={
        <PageHeader
          title="Tickets"
          action={
            // The API exports one period at a time.
            !everything && (
              <Button pending={csv.isPending} onClick={() => csv.mutate()}>
                <Download className="size-5" aria-hidden="true" />
                Exporter en CSV
              </Button>
            )
          }
        >
          {data && (
            <>
              <strong>
                {plural(data.counts.sale, 'vente')} pour {formatWhole(data.netCents)} HTG.
              </strong>{' '}
              Cliquez sur un ticket pour ressortir son reçu.
            </>
          )}
        </PageHeader>
      }
    >
      <div className="mt-7 mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <div className="col-span-full">
          <SearchBox value={search} onSearch={(text) => set({ search: text })} label="Rechercher un ticket" placeholder="Code du ticket ou article" />
        </div>
        <Filter label="Période" value={everything ? 'all' : period} onChange={(v) => set({ period: v })} className="max-md:col-span-full">
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.long}
            </option>
          ))}
          <option value="all">Depuis le début</option>
        </Filter>
        <Filter label="Vendeur" value={params.get('employeeId') ?? ''} onChange={(v) => set({ employeeId: v })}>
          <option value="">Tous les vendeurs</option>
          {employees.data?.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.fullName}
            </option>
          ))}
        </Filter>
        <Filter label="Paiement" value={params.get('methodId') ?? ''} onChange={(v) => set({ methodId: v })}>
          <option value="">Tous les paiements</option>
          {methods.data?.paymentMethods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {!m.active && ' (désactivé)'}
            </option>
          ))}
        </Filter>
      </div>
      <Segmented
        legend="Type de ticket"
        options={[
          { id: '', label: 'Tous', count: data && data.counts.sale + data.counts.refund + data.counts.cancelled },
          { id: 'sale', label: 'Ventes', count: data?.counts.sale },
          { id: 'refund', label: 'Remboursés', count: data?.counts.refund },
          { id: 'cancelled', label: 'Annulés', count: data?.counts.cancelled },
        ]}
        value={type as TicketType | ''}
        onChange={(next) => set({ type: next })}
      />

      <div ref={list} className="scroll-mt-4">
        {tickets.isPending && <Loading className="mt-8">Chargement des tickets…</Loading>}
        {csv.isError && <Alert className="mt-8">{csv.error.message}</Alert>}
        {tickets.isError && <Alert className="mt-8">{tickets.error.message}</Alert>}
        {data?.total === 0 && (
          <Empty
            title="Aucun ticket trouvé"
            action={
              search && !everything ? (
                <Button onClick={() => set({ period: 'all' })}>Chercher depuis le début</Button>
              ) : (
                <Button onClick={() => set({ search: '', type: '', employeeId: '', methodId: '', period: '' })}>Retirer les filtres</Button>
              )
            }
          >
            {search && !everything ? 'Le ticket est peut-être plus ancien que cette période.' : 'Essayez un autre mot, ou retirez un filtre.'}
          </Empty>
        )}
        {data && <Days list={data} current={shown} search={params.toString()} replace={wide} />}
        <Pagination
          page={page}
          size={PAGE_SIZE}
          total={data?.total ?? 0}
          unit="tickets"
          onChange={(next) => {
            set({ page: next === 1 ? '' : String(next) })
            list.current?.scrollIntoView?.()
          }}
        />
      </div>

      {!wide && id && (
        <Sheet title="Reçu" wall onClose={() => open(null)}>
          <div className="px-4 pb-8">
            <TicketReceipt id={id} onRefunded={open} />
          </div>
        </Sheet>
      )}
    </WithReceipt>
  )
}

type DaysProps = { list: TicketList; current: string | undefined; search: string; replace: boolean }

function Days({ list, current, search, replace }: DaysProps) {
  return list.days.map(({ day, count, netCents }) => (
    <section key={day} className="mt-8">
      <header className="flex items-center justify-between gap-4 border-text border-b-2 pb-2.5">
        <h2 className="text-[1.15rem] md:text-[1.35rem]">{formatDay(day)}</h2>
        <p className="text-right text-muted tabular-nums max-md:text-sm">
          {plural(count, 'ticket')}, <strong className="text-text">{formatWhole(netCents)} HTG</strong>
        </p>
      </header>
      <ul>
        {list.tickets
          .filter((t) => t.day === day)
          .map((t) => (
            <li key={t.id}>
              <Row ticket={t} current={String(t.id) === current} search={search} replace={replace} />
            </li>
          ))}
      </ul>
    </section>
  ))
}

type RowProps = { ticket: TicketRow; current: boolean; search: string; replace: boolean }

/** The whole line is the link. On a phone it folds in two instead of scrolling sideways. */
function Row({ ticket: t, current, search, replace }: RowProps) {
  const type = typeOf(t)
  return (
    <Link
      to={{ pathname: `/tickets/${t.id}`, search }}
      replace={replace}
      preventScrollReset
      aria-current={current ? 'true' : undefined}
      className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 border-border border-b px-2.5 py-3 leading-snug tabular-nums hover:bg-surface aria-[current=true]:rounded-[10px] aria-[current=true]:border-transparent aria-[current=true]:bg-surface aria-[current=true]:shadow-[inset_5px_0_0_var(--accent)] md:grid-cols-[3.4rem_minmax(0,1fr)_auto_6.5rem] md:gap-x-4 md:px-[.9rem]"
    >
      <time dateTime={t.createdAt} className="text-muted">
        {formatTime(t.createdAt)}
      </time>
      <span className="max-md:row-span-2">
        {itemsSummary(t.items)}
        <span className="block text-muted text-sm">{t.employeeName}</span>
      </span>
      <span className="text-right text-muted max-md:col-start-3 max-md:row-start-2 max-md:text-sm">
        <PaidOrStatus ticket={t} />
      </span>
      <span
        className={`text-right max-md:col-start-3 max-md:row-start-1 ${type === 'cancelled' ? 'font-medium text-muted line-through' : 'font-bold'}`}
      >
        {type === 'refund' && '−'}
        {formatAmount(t.totalCents)}
      </span>
    </Link>
  )
}
