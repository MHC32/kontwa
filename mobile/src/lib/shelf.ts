import { useQuery } from '@tanstack/react-query'
import type { Product } from '../../../shared/basket'
import { api } from './api'
import { useSession } from './session'

export type Category = { id: number; name: string; color: string | null }

/** What the shop sells here, asked with the seller's own token: the API knows the shop from it. */
export function useProducts(search: string, categoryId: number | null) {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['products', search, categoryId],
    // ponytail: the first hundred; a shop with more finds the rest by searching (lot D adds the scanner).
    queryFn: () =>
      api<{ products: Product[] }>(
        `/products?${new URLSearchParams({ limit: '100', search, ...(categoryId && { categoryId: String(categoryId) }) })}`,
        {
          token,
        },
      ),
    enabled: !!token,
    placeholderData: (previous) => previous,
  })
}

export function useCategories() {
  const token = useSession().shift?.token
  return useQuery({ queryKey: ['categories'], queryFn: () => api<{ categories: Category[] }>('/categories', { token }), enabled: !!token })
}

/** When the seller clocked in today, if they did: "Nadia, depuis 8 h 02". */
export function useClock() {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['clock'],
    queryFn: () => api<{ open: { inAt: string } | null }>('/timecards/mine', { token }),
    enabled: !!token,
  })
}
