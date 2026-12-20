import { useMutation } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useEmployees } from '../employees/employees'
import { download } from '../lib/api'
import { formatDate, formatTime, formatWhole, plural } from '../lib/format'
import { PERIODS, periodRange } from '../lib/period'
import { Button, buttonClass } from '../ui/Button'
import { Badge, Filter } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { Sheet } from '../ui/Sheet'
import { useExistingPage, useFilters } from '../ui/useFilters'
import { useWide } from '../ui/useWide'
import { WithReceipt } from '../ui/WithReceipt'
import { OpenDialog } from './dialogs'
import { ShiftReceipt } from './ShiftReceipt'
import { type ShiftRow, useMyShift, useShifts } from './shifts'

const PAGE_SIZE = 20

/** Every drawer of the shop, and the slip of the chosen one, as on the tickets screen. */
export function ShiftsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const wide = useWide()
  const filters = useFilters()
  const { params, set, page } = filters
  const employees = useEmployees()
  const mine = useMyShift()
  const [opening, setOpening] = useState(false)
  const employeeId = params.get('employeeId') ?? ''
  const period = PERIODS.find((p) => p.id === params.get('period'))?.id
  const chosen = new URLSearchParams({ ...(employeeId && { employeeId }), ...(period && periodRange(period)) })
  const shifts = useShifts(new URLSearchParams([...chosen, ['page', String(page)], ['limit', String(PAGE_SIZE)]]).toString())
  const csv = useMutation({ mutationFn: () => download(`/store/shifts.csv?${chosen}`) })
  const { data } = shifts
  useExistingPage(filters, data?.shifts.length, data?.total)

  const open = (shiftId: number | null) =>
    navigate({ pathname: shiftId ? `/caisses/${shiftId}` : '/caisses', search: params.toString() }, { replace: true })
  const shown = id ?? (wide ? data?.shifts[0]?.id.toString() : undefined)

  return (
    <WithReceipt
      label="Relevé de la caisse choisie"
      narrow="hidden"
      receipt={wide && shown && <ShiftReceipt id={shown} />}
      header={
        <PageHeader
          title="Caisses"
          action={
            <div className="flex flex-wrap gap-3">
              {mine.data && !mine.data.shift && <Button onClick={() => setOpening(true)}>Ouvrir ma caisse</Button>}
              {/* Another page, with its own sign-in: a plain link, in its own tab */}
              <a href="/caisse/" target="_blank" rel="noreferrer" className={buttonClass('main')}>
                Vendre
              </a>
            </div>
          }
        >
          {data && page === 1 && <Sentence shifts={data.shifts} />}
        </PageHeader>
      }
    >
      <div className="mt-7 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Filter label="Période" value={period ?? ''} onChange={(next) => set({ period: next })}>
          <option value="">Toutes les dates</option>
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.long}
            </option>
          ))}
        </Filter>
        <Filter label="Employé" value={employeeId} onChange={(next) => set({ employeeId: next })}>
          <option value="">Toute l’équipe</option>
          {employees.data?.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.fullName}
            </option>
          ))}
        </Filter>
        <Button pending={csv.isPending} disabled={!data?.total} onClick={() => csv.mutate()}>
          <Download className="size-5" aria-hidden="true" />
          Exporter en CSV
        </Button>
      </div>
      {csv.error && <Alert className="mt-4">{csv.error.message}</Alert>}
      {shifts.isPending && <Loading className="mt-8">Chargement des caisses…</Loading>}
      {shifts.error && <Alert className="mt-8">{shifts.error.message}</Alert>}
      {data?.total === 0 && (
        <Empty title="Aucune caisse">Ouvrez une caisse avant de vendre, comptez-la le soir : Kontwa dit s’il manque de l’argent.</Empty>
      )}
      <ul className="mt-6">
        {data?.shifts.map((s) => (
          <li key={s.id}>
            <Row shift={s} current={String(s.id) === shown} search={params.toString()} replace={wide} />
          </li>
        ))}
      </ul>
      <Pagination
        page={page}
        size={PAGE_SIZE}
        total={data?.total ?? 0}
        unit="caisses"
        onChange={(next) => set({ page: next === 1 ? '' : String(next) })}
      />
      {!wide && id && (
        <Sheet title="Relevé de caisse" wall onClose={() => open(null)}>
          <div className="px-4 pb-8">
            <ShiftReceipt id={id} />
          </div>
        </Sheet>
      )}
      {opening && (
        <OpenDialog
          onClose={() => setOpening(false)}
          onOpened={(shiftId) => {
            setOpening(false)
            open(shiftId)
          }}
        />
      )}
    </WithReceipt>
  )
}

function Sentence({ shifts }: { shifts: ShiftRow[] }) {
  const open = shifts.filter((s) => !s.closedAt)
  if (!open.length) return 'Aucune caisse ouverte en ce moment.'
  return (
    <>
      <strong>
        {plural(open.length, 'caisse')} {open.length > 1 ? 'ouvertes' : 'ouverte'}, {formatWhole(open.reduce((sum, s) => sum + s.expectedCents, 0))}{' '}
        HTG
      </strong>{' '}
      devraient être dans {open.length > 1 ? 'les tiroirs' : 'le tiroir'}.
    </>
  )
}

function Row({ shift: s, current, search, replace }: { shift: ShiftRow; current: boolean; search: string; replace: boolean }) {
  const gap = s.gapCents ?? 0
  return (
    <Link
      to={{ pathname: `/caisses/${s.id}`, search }}
      replace={replace}
      preventScrollReset
      aria-current={current ? 'true' : undefined}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2.5 py-3.5 tabular-nums hover:bg-surface aria-[current=true]:rounded-[10px] aria-[current=true]:border-transparent aria-[current=true]:bg-surface aria-[current=true]:shadow-[inset_5px_0_0_var(--accent)]"
    >
      <strong className="font-semibold">{s.employeeName}</strong>
      <span className="text-right">
        {!s.closedAt ? (
          <Badge tone="warning">Ouverte</Badge>
        ) : gap === 0 ? (
          <Badge tone="success">Juste</Badge>
        ) : (
          <Badge tone={gap < 0 ? 'danger' : 'muted'}>
            {gap < 0 ? 'Manque' : 'En trop'} {formatWhole(Math.abs(gap))}
          </Badge>
        )}
      </span>
      <span className="text-muted text-sm">
        {formatDate(s.openedAt)}, {formatTime(s.openedAt)}
        {s.closedAt && ` à ${formatTime(s.closedAt)}`}
      </span>
      <span className="text-right font-semibold">{formatWhole(s.countedCents ?? s.expectedCents)} HTG</span>
    </Link>
  )
}
