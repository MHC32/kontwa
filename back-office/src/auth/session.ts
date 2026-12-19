import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '../lib/api'

export type Role = 'owner' | 'manager' | 'seller'
export const ROLE_LABEL: Record<Role, string> = { owner: 'Propriétaire', manager: 'Gestionnaire', seller: 'Vendeur' }

export type Store = { id: number; name: string; address: string | null; logoId: string | null }

export type Me = {
  id: number
  fullName: string
  role: Role
  email: string | null
  store: Store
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

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api('/auth/session', { method: 'DELETE' }),
    // Whatever the answer, forget everything cached for this person.
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(ME, null)
    },
  })
}
