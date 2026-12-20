import { ArrowLeft, Check as Tick } from 'lucide-react'
import { useState } from 'react'
import { formatQuantity, formatTime, plural } from '../lib/format'
import { SERVICES, type Station } from '../settings/restaurant'
import { Button } from '../ui/Button'
import { Alert, Empty, Loading } from '../ui/messages'
import { PrintButton } from '../ui/PrintButton'
import { Segmented } from '../ui/Segmented'
import { formatWait } from './FloorPlan'
import { type Slip, type SlipLine, savedStation, saveStation, useKitchen, useSlip, useTick } from './slips'

const serviceName = (slip: Slip) => SERVICES.find((s) => s.id === slip.service)?.label ?? ''

/** What is left to make, oldest first, for a tablet on the wall of the kitchen or the bar. */
export function Kitchen({ stations, onLeave }: { stations: Station[]; onLeave: () => void }) {
  const [station, setStation] = useState(() => savedStation() ?? '')
  const [view, setView] = useState<'waiting' | 'done'>('waiting')
  const { data, error, isPending } = useKitchen(view === 'done')
  // A station removed in the settings would leave this screen empty for ever.
  const here = stations.some((s) => String(s.id) === station) ? station : ''
  const slips = data?.orders.filter((o) => !here || String(o.stationId) === here) ?? []
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 bg-wall px-4 py-3 text-on-wall">
        <Button onClick={onLeave} className="text-text">
          <ArrowLeft className="size-5" aria-hidden="true" />
          Caisse
        </Button>
        <h1 className="text-xl">{stations.find((s) => String(s.id) === here)?.name ?? 'Cuisine'}</h1>
        <p role="status" className="text-on-soft">
          {view === 'waiting' && data && plural(slips.length, 'bon')}
        </p>
        <div className="flex flex-wrap gap-3 text-text md:ml-auto">
          {stations.length > 1 && (
            <Segmented
              legend="Poste"
              options={[{ id: '', label: 'Tous' }, ...stations.map((s) => ({ id: String(s.id), label: s.name }))]}
              value={here}
              onChange={(next) => {
                setStation(next)
                saveStation(next)
              }}
            />
          )}
          <Segmented
            legend="Bons"
            options={[
              { id: 'waiting', label: 'À faire' },
              { id: 'done', label: 'Terminés' },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
      </header>
      <main className="flex-1 p-4 md:p-6">
        {error && <Alert className="mb-4">{error.message} Les bons affichés peuvent dater.</Alert>}
        {isPending && <Loading>Chargement des bons…</Loading>}
        {data && slips.length === 0 && (
          <Empty title={view === 'done' ? 'Aucun bon terminé' : 'Rien à préparer'}>
            {view === 'done' ? 'Les bons finis aujourd’hui apparaîtront ici.' : 'Les commandes envoyées par la caisse arrivent ici toutes seules.'}
          </Empty>
        )}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,310px),1fr))] items-start gap-4">
          {data &&
            slips.map((slip) => (
              <li key={slip.id}>
                <SlipCard slip={slip} now={data.now} done={view === 'done'} />
              </li>
            ))}
        </ul>
      </main>
    </div>
  )
}

/** Green, then yellow after ten minutes, then red after twenty. The minutes say it too. */
const tone = (wait: number) =>
  wait < 10 ? 'bg-success-soft text-success' : wait < 20 ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger'

function SlipCard({ slip, now, done }: { slip: Slip; now: string; done: boolean }) {
  const change = useSlip(slip.id)
  const tick = useTick()
  const wait = Math.max(0, Math.floor((new Date(now).getTime() - new Date(slip.createdAt).getTime()) / 60_000))
  const error = change.error ?? tick.error
  return (
    <article aria-label={`${slip.name}, ${slip.stationName}`} className="overflow-hidden rounded-[14px] border-2 border-border bg-surface">
      <header className={`px-4 py-3 ${done ? 'bg-border' : tone(wait)}`}>
        <p className="flex items-baseline justify-between gap-3">
          <strong className="min-w-0 break-words font-display text-[1.45rem] leading-tight">{slip.name}</strong>
          <span className="shrink-0 font-bold text-lg tabular-nums">{done ? formatTime(slip.createdAt) : formatWait(wait)}</span>
        </p>
        <p className="text-sm">{[serviceName(slip), slip.stationName, slip.employeeName].filter(Boolean).join(', ')}</p>
      </header>
      {slip.note && <p className="border-border border-b px-4 py-2.5 font-semibold">{slip.note}</p>}
      <ul>
        {slip.lines.map((line) => (
          <li key={line.id} className="border-border border-b last:border-0">
            <label className="flex min-h-14 cursor-pointer items-start gap-3 px-4 py-3 has-focus-visible:outline-3 has-focus-visible:outline-strong has-focus-visible:-outline-offset-3">
              <input
                type="checkbox"
                checked={tick.isPending && tick.variables.id === line.id ? tick.variables.done : line.done} // answers the finger at once
                disabled={done || tick.isPending}
                onChange={(e) => tick.mutate({ id: line.id, done: e.target.checked })}
                className="mt-1 size-5 shrink-0 accent-strong"
              />
              <Dish line={line} />
            </label>
          </li>
        ))}
      </ul>
      {error && <Alert className="m-3">{error.message}</Alert>}
      <footer className="flex gap-2.5 p-3 *:flex-1">
        <PrintButton
          page="size: 80mm auto; margin: 0"
          label={slip.printedAt ? 'Réimprimer' : 'Imprimer'}
          onPrint={() => change.mutate({ printed: true })}
        >
          <SlipPaper slip={slip} />
        </PrintButton>
        <Button variant={done ? 'line' : 'main'} pending={change.isPending} onClick={() => change.mutate({ done: !done })}>
          {!done && <Tick className="size-5" aria-hidden="true" />}
          {done ? 'Reprendre' : 'Terminé'}
        </Button>
      </footer>
    </article>
  )
}

const count = (line: SlipLine) => `${formatQuantity(Math.abs(line.quantity))} ×`

function Dish({ line }: { line: SlipLine }) {
  const off = line.quantity < 0
  return (
    <span className={`min-w-0 text-lg leading-snug ${line.done ? 'text-muted' : ''}`}>
      {off && <strong className="block text-base text-danger">Annulé, ne pas préparer</strong>}
      <span className={off || line.done ? 'line-through' : ''}>
        <strong className="tabular-nums">{count(line)}</strong> {line.name}
      </span>
      {line.options.length > 0 && <span className="block text-base">{line.options.join(', ')}</span>}
      {line.note && <strong className="block text-base">{line.note}</strong>}
    </span>
  )
}

/** For the ticket printer: big letters, no price. Printed twice, it says so, or the dish is made twice. */
function SlipPaper({ slip }: { slip: Slip }) {
  return (
    <div className="w-[72mm] bg-white p-[3mm] font-mono text-[14px] text-black leading-snug">
      {slip.printedAt && <p className="mb-2 border-2 border-black text-center font-bold">RÉIMPRESSION</p>}
      <p className="font-bold text-[24px] leading-tight">{slip.name}</p>
      <p>{[slip.stationName, serviceName(slip)].filter(Boolean).join(', ')}</p>
      <p>
        {formatTime(slip.createdAt)}, {slip.employeeName}
      </p>
      {slip.note && <p className="mt-2 font-bold">{slip.note}</p>}
      <div className="mt-2 border-black border-t border-dashed">
        {slip.lines.map((line) => (
          <div key={line.id} className="mt-2">
            <p className="font-bold text-[18px]">
              {line.quantity < 0 && 'ANNULÉ '}
              {count(line)} {line.name}
            </p>
            {line.options.length > 0 && <p>{line.options.join(', ')}</p>}
            {line.note && <p className="font-bold">{line.note}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}
