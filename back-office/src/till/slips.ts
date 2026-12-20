import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Service } from '../settings/restaurant'

export type SlipLine = { id: number; name: string; options: string[]; note: string | null; quantity: number; done: boolean }
/** What one station has to make, as it was sent. A quantity below zero: taken off the order. */
export type Slip = {
  id: number
  stationId: number
  stationName: string
  name: string
  service: Service | null
  note: string | null
  createdAt: string
  printedAt: string | null
  employeeName: string
  lines: SlipLine[]
}

const KEY = ['till', 'kitchen']
// ponytail: asks every five seconds; server-sent events the day a shop has enough screens for it to weigh.
export const useKitchen = (done: boolean) =>
  useQuery({
    queryKey: [...KEY, done],
    queryFn: () => api<{ orders: Slip[]; now: string }>(`/kitchen${done ? '?done=true' : ''}`),
    refetchInterval: 5_000,
    staleTime: 0,
  })

function useChange<T>(call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }) })
}
export const useTick = () =>
  useChange(({ id, done }: { id: number; done: boolean }) => api(`/kitchen/lines/${id}`, { method: 'POST', body: { done } }))
export const useSlip = (id: number) =>
  useChange((body: { done: boolean } | { printed: true }) => api(`/kitchen/orders/${id}`, { method: 'POST', body }))

/** The tablet of the kitchen opens on its own screen after a refresh, with its own station. */
const PLACE = 'kontwa-till-kitchen'
export const savedStation = (): string | null => {
  try {
    return localStorage.getItem(PLACE)
  } catch {
    return null
  }
}
export const saveStation = (station: string | null) => {
  try {
    station === null ? localStorage.removeItem(PLACE) : localStorage.setItem(PLACE, station)
  } catch {
    // Storage refused: chosen again after a refresh.
  }
}
