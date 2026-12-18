import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export type ItemFields = {
  name: string
  categoryId: number | null
  priceCents: number | null
  costCents: number | null
  soldBy: 'unit' | 'weight'
  sku: string | null
  barcode: string | null
  trackStock: boolean
  lowStockAt: number | null
}

export type ItemRow = ItemFields & {
  id: number
  categoryName: string | null
  categoryColor: string | null
  stock: number
  archived: boolean
  low: boolean
}

export type Item = ItemRow & { sold: boolean }
export type Category = { id: number; name: string; color: string | null }

export const useItems = (filters: string) =>
  useInfiniteQuery({
    queryKey: ['items', filters],
    queryFn: ({ pageParam }) =>
      api<{ products: ItemRow[]; nextAfter: number | null }>(`/store/products?${filters}${pageParam ? `&after=${pageParam}` : ''}`),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextAfter,
  })

export const useItem = (id: string | undefined) =>
  useQuery({ queryKey: ['item', id], queryFn: () => api<Item>(`/store/products/${id}`), enabled: id !== undefined })

export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api<{ categories: Category[] }>('/categories') })

/** Every change of the catalog can move the lists, the item and the stock alerts of the dashboard. */
function useCatalogChange<T>(call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: call,
    // Also after an error: if only the answer was lost, the screen shows what was really saved.
    onSettled: () => Promise.all(['items', 'item', 'categories', 'summary'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

export const useSaveItem = (id: number | undefined) =>
  useCatalogChange((item: ItemFields & { stock?: number }) =>
    id === undefined ? api('/store/products', { method: 'POST', body: item }) : api(`/store/products/${id}`, { method: 'PUT', body: item }),
  )

export const useArchiveItem = (id: number) =>
  useCatalogChange((archived: boolean) => api(`/store/products/${id}/archived`, { method: 'PUT', body: { archived } }))

export const useAdjustStock = (id: number) =>
  useCatalogChange((change: { add: number } | { count: number }) => api(`/store/products/${id}/stock`, { method: 'POST', body: change }))

export const useSaveCategory = (id: number | undefined) =>
  useCatalogChange((body: { name: string; color: string }) =>
    id === undefined ? api('/categories', { method: 'POST', body }) : api(`/categories/${id}`, { method: 'PUT', body }),
  )

export const useDeleteCategory = (id: number) => useCatalogChange((_: undefined) => api(`/categories/${id}`, { method: 'DELETE' }))
