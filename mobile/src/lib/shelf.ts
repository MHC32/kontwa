import { useQuery } from '@tanstack/react-query'
import type { Product } from '../../../shared/basket'
import { api } from './api'
import { isCut, recall, remembered } from './offline'
import { useSession } from './session'

export type Category = { id: number; name: string; color: string | null }

/** The whole shelf, kept on the phone for the day the network is gone. */
export const SHELF = '/products?limit=5000'

/** The search of the API: a name in part, a barcode exactly. A copy kept before the favorites existed has none. */
export function searchShelf(products: Product[], search: string, categoryId: number | null, favorite = false) {
  const text = search.toLowerCase()
  return products.filter(
    (p) =>
      (!text || p.name.toLowerCase().includes(text) || p.barcode === search) &&
      (categoryId === null || p.categoryId === categoryId) &&
      (!favorite || p.favorite === true),
  )
}

/**
 * What the shop sells here, asked with the seller's own token: the API knows the shop from it.
 * Without a connection, the same search on the shelf kept on the phone, at the prices it had then.
 */
export async function findProducts(
  storeId: number,
  token: string | undefined,
  search: string,
  categoryId: number | null,
  limit: number,
  favorite = false,
) {
  try {
    const query = new URLSearchParams({
      limit: String(limit),
      search,
      ...(categoryId && { categoryId: String(categoryId) }),
      ...(favorite && { favorite: 'true' }),
    })
    return (await api<{ products: Product[] }>(`/products?${query}`, { token })).products
  } catch (error) {
    const kept = isCut(error) ? recall<{ products: Product[] }>(storeId, SHELF) : null
    if (!kept) throw error
    return searchShelf(kept.products, search, categoryId, favorite).slice(0, limit)
  }
}

export function useProducts(search: string, categoryId: number | null) {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['products', search, categoryId],
    // ponytail: the first hundred; a shop with more finds the rest by searching or scanning.
    queryFn: async () => ({ products: await findProducts(till!.storeId, token, search, categoryId, 100) }),
    enabled: !!token && !!till,
    placeholderData: (previous) => previous,
  })
}

/** The first tab of the till; without any, the tab is not there. 30 at most, chosen in the back-office for the whole shop. */
export function useFavorites() {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['products', 'favorites'], // asked again after each sale, with the other searches
    queryFn: async () => ({ products: await findProducts(till!.storeId, token, '', null, 100, true) }),
    enabled: !!token && !!till,
  })
}

/** Asked when a seller signs in, then every quarter of an hour: not after each sale, a whole shelf is heavy on a weak signal. */
export function useShelf() {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['shelf', till?.storeId],
    queryFn: () => remembered(till!.storeId, SHELF, () => api<{ products: Product[] }>(SHELF, { token })),
    enabled: !!token && !!till,
    staleTime: 15 * 60_000,
    refetchInterval: process.env.NODE_ENV === 'test' ? false : 15 * 60_000,
  })
}

export function useCategories() {
  const { till, shift } = useSession()
  const token = shift?.token
  return useQuery({
    queryKey: ['categories'],
    queryFn: () => remembered(till!.storeId, '/categories', () => api<{ categories: Category[] }>('/categories', { token })),
    enabled: !!token && !!till,
  })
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

export type Notice = { id: number; kind: 'low_stock' | 'device' | 'refund'; text: string; createdAt: string; unread: boolean }

/** How many notifications are new: asked every 30 s while the till is open, not in tests where a timer would outlive them. */
export function useUnread() {
  const token = useSession().shift?.token
  return useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api<{ unread: number }>('/notifications/count', { token }),
    enabled: !!token,
    refetchInterval: process.env.NODE_ENV === 'test' ? false : 30_000,
  })
}

/** Sizes, extras, a price or a weight to type: asked in the next step of this lot. Until then such an item waits. */
export const asksFirst = (p: Product) => p.priceCents === null || p.soldBy === 'weight' || p.modifierIds.length > 0 || p.familyId !== null
