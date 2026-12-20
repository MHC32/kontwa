import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export type ShiftRow = {
  id: number
  employeeId: number
  employeeName: string
  openedAt: string
  closedAt: string | null
  floatCents: number
  expectedCents: number
  countedCents: number | null
  gapCents: number | null // negative when money is missing
  note: string | null
  closedByName: string | null
}
export type Shift = ShiftRow & {
  saleCount: number
  cash: { salesCents: number; refundsCents: number; cancelledCents: number; cardsCents: number; paidInCents: number; paidOutCents: number }
  payments: Array<{ name: string; kind: string; amountCents: number }>
  movements: Array<{ id: number; amountCents: number; reason: string; createdAt: string; employeeName: string; approvedByName: string | null }>
}

const live = { staleTime: 0 } // the tills go on selling while the page is open
export const useShifts = (filters: string) =>
  useQuery({
    queryKey: ['shifts', filters],
    queryFn: () => api<{ shifts: ShiftRow[]; total: number }>(`/store/shifts?${filters}`),
    placeholderData: (previous) => previous,
    ...live,
  })
export const useShift = (id: string | undefined) =>
  useQuery({ queryKey: ['shifts', 'one', id], queryFn: () => api<Shift>(`/shifts/${id}`), enabled: id !== undefined, ...live })
export const useMyShift = () =>
  useQuery({ queryKey: ['shifts', 'mine'], queryFn: () => api<{ required: boolean; shift: Shift | null }>('/shifts/current'), ...live })

function useShiftChange<T>(path: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: T) => api<Shift>(path, { method: 'POST', body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['shifts'] }),
  })
}
export const useOpenShift = () => useShiftChange<{ clientId: string; floatCents: number }>('/shifts')
export const useMoveCash = (id: number) =>
  useShiftChange<{ clientId: string; amountCents: number; reason: string; approverPin?: string }>(`/shifts/${id}/movements`)
export const useCloseShift = (id: number) => useShiftChange<{ countedCents: number; note: string }>(`/shifts/${id}/close`)
