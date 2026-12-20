const HAITI = 'America/Port-au-Prince'

/** A calendar day in Haiti as YYYY-MM-DD, whatever the time zone of the computer showing the page. */
export const haitiDay = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: HAITI }).format(date)

export const PERIODS = [
  { id: 'today', label: 'Aujourd’hui', long: 'Aujourd’hui', days: 1 },
  { id: '7d', label: '7 jours', long: '7 derniers jours', days: 7 },
  { id: '30d', label: '30 jours', long: '30 derniers jours', days: 30 },
] as const

export type PeriodId = (typeof PERIODS)[number]['id']

/** The last `days` days, today included. Days are counted on the calendar, so a DST change cannot shift them. */
export function periodRange(id: PeriodId, today = haitiDay()) {
  const days = PERIODS.find((p) => p.id === id)?.days ?? 7
  const start = new Date(`${today}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - (days - 1))
  return { from: start.toISOString().slice(0, 10), to: today }
}

/** The day before: "2026-03-01" → "2026-02-28". */
export function dayBefore(day = haitiDay()) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** Change from the previous period in %, or null when there is nothing to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null
  return Math.round(((current - previous) / Math.abs(previous)) * 100)
}

const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: HAITI, dateStyle: 'short', timeStyle: 'short' })
/** For <input type="datetime-local">: the date and time read on a clock in Haiti, "2026-03-10T08:00". */
export const haitiClock = (date: Date) => parts.format(date).replace(' ', 'T')

/** The opposite: what a clock in Haiti shows → the instant. Haiti changes its clocks, so the offset depends on the day. */
export function fromHaitiClock(clock: string): Date {
  const asUtc = Date.parse(`${clock}:00Z`)
  const offset = (at: number) => Date.parse(`${haitiClock(new Date(at))}:00Z`) - at
  // Twice: the first guess may fall on the other side of the change.
  return new Date(asUtc - offset(asUtc - offset(asUtc)))
}
