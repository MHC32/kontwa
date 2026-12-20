import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Download, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { download } from '../lib/api'
import { formatDateTime, formatDay, formatMinutes, formatTime, plural } from '../lib/format'
import { haitiDay, PERIODS, periodRange } from '../lib/period'
import { Button, linkClass } from '../ui/Button'
import { Badge, Filter } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { useFilters } from '../ui/useFilters'
import { useEmployees } from './employees'
import { HoursDialog, RemoveHoursDialog } from './HoursDialogs'
import { isForgotten, type Timecard, type TimecardEdit, useHours } from './hours'

type Open = { kind: 'save'; card: Timecard | null } | { kind: 'remove'; card: Timecard } | null

/** Who worked, and how long. People clock in at the till; here the forgotten exits are put right. */
export function HoursPage() {
  const { params, set } = useFilters()
  const employees = useEmployees()
  const [dialog, setDialog] = useState<Open>(null)
  const period = PERIODS.find((p) => p.id === params.get('period'))?.id ?? '7d'
  const employeeId = params.get('employeeId') ?? ''
  const query = new URLSearchParams({ ...periodRange(period), ...(employeeId && { employeeId }) }).toString()
  const hours = useHours(query)
  const csv = useMutation({ mutationFn: () => download(`/store/timecards.csv?${query}`) })
  const { data } = hours
  const here = data?.people.filter((p) => p.here) ?? []
  const days = [...new Set(data?.timecards.map((c) => c.day))]
  return (
    <>
      <Link to="/employes" className={`mb-4 inline-flex items-center gap-2 ${linkClass}`}>
        <ArrowLeft className="size-5" aria-hidden="true" />
        Employés
      </Link>
      <PageHeader
        title="Heures de travail"
        action={
          <div className="flex flex-wrap gap-3">
            <Button pending={csv.isPending} disabled={!data?.timecards.length} onClick={() => csv.mutate()}>
              <Download className="size-5" aria-hidden="true" />
              Exporter en CSV
            </Button>
            <Button variant="main" onClick={() => setDialog({ kind: 'save', card: null })}>
              <Plus className="size-5" aria-hidden="true" />
              Ajouter des heures
            </Button>
          </div>
        }
      >
        {data && (
          <>
            <strong>
              {here.length ? `Au travail maintenant : ${here.map((p) => p.employeeName).join(', ')}.` : 'Personne au travail maintenant.'}
            </strong>{' '}
            Chacun pointe à la caisse, avec son PIN.
          </>
        )}
      </PageHeader>
      <div className="mt-7 mb-6 grid gap-3 sm:grid-cols-2 lg:w-2/3">
        <Filter label="Période" value={period} onChange={(next) => set({ period: next })}>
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
      </div>
      {csv.error && <Alert className="mb-5">{csv.error.message}</Alert>}
      {hours.isPending && <Loading>Chargement des heures…</Loading>}
      {hours.error && <Alert>{hours.error.message}</Alert>}
      {data?.timecards.length === 0 && (
        <Empty title="Aucune heure sur cette période">À la caisse, touchez « Ma caisse » puis « Pointer mon arrivée ».</Empty>
      )}
      {data && data.timecards.length > 0 && (
        <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-labelledby="totals" className="rounded-2xl bg-surface p-6 xl:order-last">
            <h2 id="totals" className="text-xl">
              Total par personne
            </h2>
            <ul className="mt-3">
              {data.people.map((p) => (
                <li key={p.employeeId} className="flex justify-between gap-4 border-border border-b py-3 tabular-nums last:border-0">
                  <span>
                    {p.employeeName}
                    <span className="block text-muted text-sm">{plural(p.cards, 'pointage')}</span>
                  </span>
                  <strong>{formatMinutes(p.minutes)}</strong>
                </li>
              ))}
            </ul>
          </section>
          <div className="grid gap-7">
            {days.map((day) => (
              <section key={day} aria-label={formatDay(day)}>
                <h2 className="text-lg">{day === haitiDay() ? 'Aujourd’hui' : formatDay(day)}</h2>
                <ul>
                  {data.timecards
                    .filter((c) => c.day === day)
                    .map((c) => (
                      <Card
                        key={c.id}
                        card={c}
                        onChange={() => setDialog({ kind: 'save', card: c })}
                        onRemove={() => setDialog({ kind: 'remove', card: c })}
                      />
                    ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
      {dialog?.kind === 'save' && <HoursDialog card={dialog.card} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveHoursDialog card={dialog.card} onClose={() => setDialog(null)} />}
    </>
  )
}

function Card({ card: c, onChange, onRemove }: { card: Timecard; onChange: () => void; onRemove: () => void }) {
  const forgotten = !c.outAt && isForgotten(c.inAt)
  return (
    <li className="border-border border-b py-3.5 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
        <p>
          <strong className="font-semibold">{c.employeeName}</strong>
          <span className="block text-muted">
            {formatTime(c.inAt)}
            {c.outAt ? ` à ${formatTime(c.outAt)}` : ', encore au travail'}
          </span>
        </p>
        <p className="flex items-center gap-4">
          {forgotten ? <Badge tone="warning">Départ oublié ?</Badge> : <strong>{formatMinutes(c.minutes)}</strong>}
          {c.editable && (
            <>
              <button type="button" onClick={onChange} aria-label={`Corriger les heures de ${c.employeeName}`} className={linkClass}>
                Corriger
              </button>
              <button type="button" onClick={onRemove} aria-label={`Retirer les heures de ${c.employeeName}`} className={linkClass}>
                Retirer
              </button>
            </>
          )}
        </p>
      </div>
      {c.edits.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-muted text-sm">Corrigé à la main</summary>
          <ul className="mt-2 grid gap-1.5 text-sm">
            {c.edits.map((e) => (
              <li key={e.createdAt}>{editWords(e)}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

const editWords = (e: TimecardEdit) =>
  `${formatDateTime(e.createdAt)}, ${e.byName} : ${
    e.kind === 'added'
      ? 'ajouté'
      : `avant, ${e.oldInAt ? formatTime(e.oldInAt) : '?'} à ${e.oldOutAt ? formatTime(e.oldOutAt) : '(départ non pointé)'}`
  }. Motif : ${e.reason}`
