import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '../lib/api'
import { openStore, setOpenStore } from '../lib/open-store'
import { silencePush } from '../lib/push'
import type { Right } from './rights'

export type Role = 'owner' | 'manager' | 'seller'
export const ROLE_LABEL: Record<Role, string> = { owner: 'Propriétaire', manager: 'Gestionnaire', seller: 'Vendeur' }

export type Store = { id: number; name: string; address: string | null; phone: string | null; logoId: string | null }

export type Me = {
  id: number
  fullName: string
  role: Role
  rights: Right[] // what the owner lets this role do; everything for the owner
  email: string | null
  store: Store // the open one
  stores: Array<Pick<Store, 'id' | 'name' | 'logoId'>> // every shop this person may open
}

export const ME = ['me'] as const

/** The signed-in person, or null. A 401 is not an error here: it just means "nobody is signed in". */
export function useMe() {
  return useQuery({
    queryKey: ME,
    queryFn: async () => {
      try {
        return await api<Me>('/me')
      } catch (error) {
        // Someone else signed in on this device, or the shop was taken away: back to the person's own shop.
        if (error instanceof ApiError && error.code === 'store_forbidden' && openStore() !== null) {
          setOpenStore(null)
          return await api<Me>('/me')
        }
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null
        throw error
      }
    },
    retry: false,
    staleTime: 5 * 60_000,
  })
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (credentials: { identifier: string; password: string }) => api('/auth/session', { method: 'POST', body: credentials }),
    // The cookie is set; /me tells who it belongs to (with the store, which the login answer does not carry).
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME }),
  })
}

export type Signup = { storeName: string; fullName: string; email: string; password: string }
export function useSignup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Signup) => api('/auth/signup', { method: 'POST', body }),
    onSuccess: () => {
      setOpenStore(null) // another account may have left its own shop open here
      return queryClient.invalidateQueries({ queryKey: ME })
    },
  })
}

export const useForgotPassword = () =>
  useMutation({ mutationFn: (identifier: string) => api('/auth/password/forgot', { method: 'POST', body: { identifier } }) })

export const useResetPassword = () =>
  useMutation({ mutationFn: (body: { token: string; password: string }) => api('/auth/password/reset', { method: 'POST', body }) })

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await silencePush() // a browser left signed out tells nobody anything
      await api('/auth/session', { method: 'DELETE' })
    },
    // Whatever the answer, forget everything cached for this person.
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(ME, null)
    },
  })
}
