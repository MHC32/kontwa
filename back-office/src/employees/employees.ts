import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Role } from '../auth/session'
import { api } from '../lib/api'

export type EmployeeRow = {
  id: number
  fullName: string
  role: Role
  status: 'active' | 'inactive'
  hasPin: boolean
  commissionRate: number | null
  storeIds: number[]
} // commission null: not yours to see
export type Employee = EmployeeRow & {
  email: string | null
  phone: string | null
  hasPassword: boolean
  editable: boolean
}
export type EmployeeFields = {
  fullName: string
  role: Role
  email: string | null
  phone: string | null
  commissionRate: number
  password: string | null
  storeIds?: number[] // left out when there is only one shop to choose
}

export const useEmployees = () => useQuery({ queryKey: ['employees'], queryFn: () => api<{ employees: EmployeeRow[] }>('/employees') })

export type SellerSales = { employeeId: number; saleCount: number; netCents: number }

export const useTeamSales = (from: string, to: string, enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ['team-sales', from, to],
    queryFn: () => api<{ employees: SellerSales[] }>(`/reports/employees?from=${from}&to=${to}`),
  })

export const useEmployee = (id: string | undefined) =>
  useQuery({ queryKey: ['employee', id], queryFn: () => api<Employee>(`/employees/${id}`), enabled: id !== undefined })

function useTeamChange<T>(call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: call,
    // Also after an error: if only the answer was lost, the screen shows what was really saved. 'me': the owner may edit herself.
    onSettled: () => Promise.all(['employees', 'employee', 'me', 'stores'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

export const useSaveEmployee = (id: number | undefined) =>
  useTeamChange((person: EmployeeFields & { pin?: string | null }) =>
    id === undefined ? api('/employees', { method: 'POST', body: person }) : api(`/employees/${id}`, { method: 'PUT', body: person }),
  )

export const useSetPin = (id: number) => useTeamChange((pin: string) => api(`/employees/${id}/pin`, { method: 'PUT', body: { pin } }))

export const useSetPassword = (id: number) =>
  useTeamChange((body: { password: string; currentPassword?: string }) => api(`/employees/${id}/password`, { method: 'PUT', body }))

export const useSetActive = (id: number) => useTeamChange((active: boolean) => api(`/employees/${id}/active`, { method: 'PUT', body: { active } }))
