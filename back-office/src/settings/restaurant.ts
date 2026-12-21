import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
/** How an order is served. Same values as the API (src/kitchen.ts). */
import type { Service } from '../../../shared/basket'
import { api } from '../lib/api'

export type { Service }
export const SERVICES: ReadonlyArray<{ id: Service; label: string }> = [
  { id: 'here', label: 'Sur place' },
  { id: 'takeaway', label: 'À emporter' },
  { id: 'delivery', label: 'Livraison' },
]
export type DiningTable = { id: number; room: string; name: string }
export type Station = { id: number; name: string; categoryIds: number[] }
export type Restaurant = { enabled: boolean; tables: DiningTable[]; stations: Station[] }

const KEY = ['restaurant']
export const useRestaurant = () => useQuery({ queryKey: KEY, queryFn: () => api<Restaurant>('/restaurant') })
/** Null in a shop, so each screen asks one question: is there a restaurant? */
export function useOpenRestaurant(): Restaurant | null {
  const { data } = useRestaurant()
  return data?.enabled ? data : null
}

function useChange<T>(call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }) })
}
export const useSwitchRestaurant = () => useChange((enabled: boolean) => api('/restaurant', { method: 'PUT', body: { enabled } }))
export const useAddTables = () => useChange((body: { room: string; names: string[] }) => api('/restaurant/tables', { method: 'POST', body }))
export const useSaveTable = (id: number) =>
  useChange((body: { room: string; name: string }) => api(`/restaurant/tables/${id}`, { method: 'PUT', body }))
export const useSaveStation = (id: number | undefined) =>
  useChange((body: Omit<Station, 'id'>) =>
    api(id === undefined ? '/restaurant/stations' : `/restaurant/stations/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
  )
export const useRemove = (what: 'tables' | 'stations') => useChange((id: number) => api(`/restaurant/${what}/${id}`, { method: 'DELETE' }))

/** The tables of each room, rooms in the order they were made. */
export const byRoom = (tables: DiningTable[]) =>
  [...new Set(tables.map((t) => t.room))].map((room) => [room, tables.filter((t) => t.room === room)] as const)

/** "Table 5", "Table 6"…: after the highest number already there. */
export function nextTables(tables: DiningTable[], count: number): string[] {
  const highest = Math.max(0, ...tables.map((t) => Number(/^Table (\d+)$/i.exec(t.name)?.[1] ?? 0)))
  return Array.from({ length: count }, (_, i) => `Table ${highest + i + 1}`)
}
