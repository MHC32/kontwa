import { formatHtg } from '../lib/format'
import { byRoom, type DiningTable } from '../settings/restaurant'
import type { OpenTicketRow } from './till'

type FloorPlanProps = {
  tables: DiningTable[]
  tickets: OpenTicketRow[]
  chosen?: number | null
  disabled?: (table: DiningTable, ticket: OpenTicketRow | undefined) => boolean
  onTable: (table: DiningTable, ticket: OpenTicketRow | undefined) => void
}

const minutes = (since: string) => Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 60_000))
/** "8 min", "1 h 05". */
export const formatWait = (wait: number) => (wait < 60 ? `${wait} min` : `${Math.floor(wait / 60)} h ${String(wait % 60).padStart(2, '0')}`)

/** The rooms as they are: who sits where, since when, and for how much. */
export function FloorPlan({ tables, tickets, chosen, disabled, onTable }: FloorPlanProps) {
  return (
    <div className="grid gap-5">
      {byRoom(tables).map(([room, inside]) => (
        <section key={room} aria-label={room}>
          <h3 className="font-semibold">{room}</h3>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2.5">
            {inside.map((table) => {
              const ticket = tickets.find((t) => t.tableId === table.id)
              return (
                <li key={table.id}>
                  <button
                    type="button"
                    aria-pressed={chosen === undefined ? undefined : chosen === table.id}
                    disabled={disabled?.(table, ticket) ?? false}
                    onClick={() => onTable(table, ticket)}
                    className={`grid min-h-[84px] w-full content-center rounded-[14px] border-2 px-2 py-2.5 text-center leading-snug aria-pressed:border-strong aria-pressed:bg-strong aria-pressed:text-on-strong disabled:opacity-50 ${
                      ticket ? 'border-transparent bg-accent text-on-accent' : 'border-border border-dashed hover:border-strong'
                    }`}
                  >
                    <strong className="break-words">{table.name}</strong>
                    {ticket ? (
                      <span className="text-sm tabular-nums">
                        {formatHtg(ticket.grossCents)}
                        <span className="block">{formatWait(minutes(ticket.createdAt))}</span>
                      </span>
                    ) : (
                      <span className="text-sm">Libre</span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
