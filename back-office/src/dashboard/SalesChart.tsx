import { formatHtg, formatWhole } from '../lib/format'
import type { Summary } from './summary'

const weekday = new Intl.DateTimeFormat('fr-HT', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })

/** Bars in plain CSS; the best one stands out. Past two weeks only a few bars carry a label. */
export function SalesChart({ series }: { series: Summary['series'] }) {
  const { granularity, points } = series
  const best = Math.max(...points.map((p) => p.netCents), 0)
  const total = points.reduce((sum, p) => sum + p.netCents, 0)
  const crowded = points.length > 14
  const label = (text: string) => (granularity === 'hour' ? `${Number(text)} h` : weekday.format(new Date(`${text}T00:00:00Z`)).replace('.', ''))

  return (
    <figure className="mt-5">
      <div aria-hidden="true" className="relative grid auto-cols-fr grid-flow-col gap-[clamp(3px,1vw,14px)] text-center">
        {points.map((p, i) => {
          const isBest = best > 0 && p.netCents === best
          return (
            <div key={p.label} className="min-w-0" title={`${label(p.label)} : ${formatHtg(p.netCents)}`}>
              <div className="flex h-68 flex-col justify-end">
                {p.netCents > 0 && (isBest || !crowded) && (
                  <span className={`mb-1 flex justify-center whitespace-nowrap font-semibold text-xs sm:text-sm ${isBest ? '' : 'text-muted'}`}>
                    {formatWhole(p.netCents)}
                  </span>
                )}
                {/* A day of refunds can be negative: it has no bar. */}
                <span
                  className={`block min-h-0.5 rounded-t-md ${isBest ? 'bg-accent' : 'bg-bar'}`}
                  style={{ height: best > 0 ? `${(Math.max(p.netCents, 0) / best) * 88}%` : 0 }}
                />
              </div>
              <span className="mt-2 flex h-5 justify-center whitespace-nowrap text-muted text-xs sm:text-sm">
                {(!crowded || i % 5 === 2) && label(p.label)}
              </span>
            </div>
          )
        })}
        <span className="absolute inset-x-0 top-68 h-0.5 bg-text" />
      </div>
      {/* The chart is drawn for the eyes; screen readers get the figure in words. */}
      <figcaption className="sr-only">
        {formatHtg(total)} de ventes nettes sur {points.length} {granularity === 'hour' ? 'heures' : 'jours'}.
      </figcaption>
    </figure>
  )
}
