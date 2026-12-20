import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export type TimecardEdit = {
  kind: 'added' | 'changed' | 'removed'
  reason: string
  byName: string
  createdAt: string
  oldInAt: string | null
  oldOutAt: string | null
}
export type Timecard = {
  id: number
  employeeId: number
  employeeName: string
  inAt: string
  outAt: string | null
  day: string
  minutes: number
  edits: TimecardEdit[]
  editable: boolean // nobody corrects their own hours, except the owner
}
export type PersonHours = { employeeId: number; employeeName: string; minutes: number; cards: number; here: boolean }

/** Nobody works sixteen hours in a row: the exit was not clocked. */
export const isForgotten = (inAt: string) => Date.now() - Date.parse(inAt) > 16 * 3_600_000

export const useHours = (filters: string) =>
  useQuery({
    queryKey: ['hours', filters],
    queryFn: () => api<{ timecards: Timecard[]; people: PersonHours[] }>(`/store/timecards?${filters}`),
    placeholderData: (previous) => previous,
    staleTime: 0,
  })

function useHoursChange<T>(call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => queryClient.invalidateQueries({ queryKey: ['hours'] }) })
}
export type HoursFields = { inAt: string; outAt: string; reason: string }
export const useSaveHours = (cardId: number | null) =>
  useHoursChange((body: HoursFields & { employeeId: number }) => {
    const { employeeId: _, ...change } = body
    return cardId === null ? api('/store/timecards', { method: 'POST', body }) : api(`/store/timecards/${cardId}`, { method: 'PUT', body: change })
  })
export const useRemoveHours = (cardId: number) =>
  useHoursChange((reason: string) => api(`/store/timecards/${cardId}/remove`, { method: 'POST', body: { reason } }))
