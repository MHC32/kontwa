import { HttpError } from './http.js'

export const TIMEZONE = 'America/Port-au-Prince'
const MAX_DAYS = 366
export const DAY_MS = 86_400_000
export const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** Number of days in the period, both ends included. Refuses a reversed or too long one. */
export function periodDays(from: string, to: string): number {
  const days = (dayMs(to) - dayMs(from)) / DAY_MS + 1
  if (days < 1) throw new HttpError(400, 'invalid_range', 'La date de début doit précéder la date de fin')
  if (days > MAX_DAYS) throw new HttpError(400, 'range_too_long', `Choisissez une période d’au plus ${MAX_DAYS} jours`)
  return days
}
