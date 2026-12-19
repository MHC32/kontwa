import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../lib/api'
import { setOpenStore } from '../lib/open-store'

export type StoreToday = {
  id: number
  name: string
  address: string | null
  logoId: string | null
  employeeCount: number
  lowCount: number
  saleCount: number
  netCents: number
}

export const useStores = () => useQuery({ queryKey: ['stores'], queryFn: () => api<{ stores: StoreToday[] }>('/stores') })

export function useCreateStore() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { name: string; address: string }) => api<{ id: number }>('/stores', { method: 'POST', body }),
    onSettled: () => Promise.all(['stores', 'me'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

/**
 * Opens another shop on the same page. Everything read so far belongs to the previous one, so it is all forgotten:
 * a figure, a price or a half-filled form of one shop never shows in another.
 */
export function useOpenStore() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  return (id: number, to = `/${pathname.split('/')[1]}`) => {
    setOpenStore(id)
    navigate(to) // the list, without the ticket or the filters of the previous shop
    return queryClient.resetQueries()
  }
}
