import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { api } from '../lib/api'
import { type ImageChange, saveImage } from '../lib/image'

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
  idealStock: number | null // what an order should bring the shelf back to
  description: string | null
  color: string | null // of its tile when it has no photo
  modifierIds: number[]
  taxIds?: number[]
  favorite: boolean // on the first tab of the tills of the open shop
}

export type ItemRow = ItemFields & {
  id: number
  categoryName: string | null
  categoryColor: string | null
  stock: number
  available: boolean
  archived: boolean
  low: boolean
  photoId: string | null
  // One version of an item (a size, a colour); all null for an item with a single version.
  familyId: number | null
  familyName: string | null
  optionValues: string[] | null
  composite: boolean // made of other items: at the sale, or ahead when its own stock is tracked
}
/** What goes in one of a composite item. */
export type Component = { quantity: number; item: Pick<ItemRow, 'id' | 'name' | 'photoId' | 'soldBy' | 'trackStock' | 'costCents' | 'stock'> }

export type ListedItem = ItemRow & { soldThisWeek: number; categoryCount: number } // the whole shelf, even when a page cuts it
/** What one shop changes to the item; a null price is the common one. */
export type ItemInStore = {
  storeId: number
  name: string
  stock: number
  lowStockAt: number | null
  idealStock: number | null
  priceCents: number | null
  available: boolean
}
/** `priceCents` is what the open shop charges, `basePriceCents` what every shop charges unless it has its own. */
export type Item = ItemRow & { sold: boolean; basePriceCents: number | null; components: Component[]; stores: ItemInStore[] }
export type ItemList = { products: ListedItem[]; total: number; counts: { selling: number; low: number; archived: number } }
export type Category = { id: number; name: string; color: string | null; itemCount: number } // itemCount: archived ones left out

export const useItems = (filters: string) =>
  useQuery({
    queryKey: ['items', filters],
    queryFn: () => api<ItemList>(`/store/products?${filters}`),
    placeholderData: (previous) => previous, // the shelves stay on screen while the next ones load
  })

export const useItem = (id: string | undefined) =>
  useQuery({ queryKey: ['item', id], queryFn: () => api<Item>(`/store/products/${id}`), enabled: id !== undefined })

export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api<{ categories: Category[] }>('/categories') })

/** Every change of the catalog or of a stock can move the lists, the item and the stock alerts of the dashboard. */
export function useCatalogChange<T, R>(call: (input: T) => Promise<R>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: call,
    // Also after an error: if only the answer was lost, the screen shows what was really saved.
    onSettled: () =>
      Promise.all(
        ['items', 'item', 'family', 'modifiers', 'categories', 'summary', 'stores', 'stock', 'orders', 'suppliers'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  })
}

type ItemBody = ItemFields & { components: Array<{ productId: number; quantity: number }> }
type ItemToSave = { fields: ItemBody; stock: number; photo: ImageChange }

/** The item first, then its photo. If only the photo fails, saving again updates the new item instead of creating a second one. */
export function useSaveItem(id: number | undefined) {
  const savedId = useRef(id)
  return useCatalogChange(async ({ fields, stock, photo }: ItemToSave) => {
    if (savedId.current === undefined) {
      const created = await api<{ id: number }>('/store/products', { method: 'POST', body: { ...fields, stock } })
      savedId.current = created.id
    } else await api(`/store/products/${savedId.current}`, { method: 'PUT', body: fields })
    if (photo !== undefined) await saveImage(`/store/products/${savedId.current}/photo`, photo)
  })
}

/** What every version of an item shares. `options` names what tells them apart: ["Taille", "Couleur"]. */
export type FamilyFields = Pick<ItemFields, 'name' | 'categoryId' | 'soldBy' | 'trackStock'> & { options: string[] }
export type NewVariant = Pick<ItemFields, 'priceCents' | 'costCents' | 'sku' | 'barcode' | 'lowStockAt'> & { optionValues: string[]; stock: number }
export type Variant = Pick<ItemRow, 'id' | 'priceCents' | 'costCents' | 'stock' | 'photoId' | 'archived'> & { optionValues: string[] }
export type Family = FamilyFields & { id: number; sold: boolean; variants: Variant[] }

export const useFamily = (id: number | undefined) =>
  useQuery({ queryKey: ['family', id], queryFn: () => api<Family>(`/store/families/${id}`), enabled: id !== undefined })
export const useCreateFamily = () =>
  useCatalogChange((body: FamilyFields & { variants: NewVariant[] }) => api<{ id: number }>('/store/families', { method: 'POST', body }))
export const useSaveFamily = (id: number) => useCatalogChange((body: FamilyFields) => api(`/store/families/${id}`, { method: 'PUT', body }))
export const useAddVariant = (familyId: number) =>
  useCatalogChange((variant: NewVariant) => api(`/store/families/${familyId}/variants`, { method: 'POST', body: { variants: [variant] } }))
export const useArchiveFamily = (id: number) =>
  useCatalogChange((archived: boolean) => api(`/store/families/${id}/archived`, { method: 'PUT', body: { archived } }))
/** An item already in sale becomes the first version of a family. */
export const useStartFamily = (itemId: number) =>
  useCatalogChange((body: { options: string[]; optionValues: string[] }) =>
    api<{ id: number }>(`/store/products/${itemId}/family`, { method: 'POST', body }),
  )

export const useSaveShelf = (id: number, storeId: number) =>
  useCatalogChange((body: Pick<ItemInStore, 'priceCents' | 'lowStockAt' | 'idealStock' | 'available'>) =>
    api(`/store/products/${id}/stores/${storeId}`, { method: 'PUT', body }),
  )

export const useArchiveItem = (id: number) =>
  useCatalogChange((archived: boolean) => api(`/store/products/${id}/archived`, { method: 'PUT', body: { archived } }))

export type StockChange = { reason: 'receipt' | 'loss' | 'breakage' | 'count'; quantity: number; note?: string; clientId: string }

export const useAdjustStock = (id: number) =>
  useCatalogChange((change: StockChange) => api(`/store/products/${id}/stock`, { method: 'POST', body: change }))

export const useSaveCategory = (id: number | undefined) =>
  useCatalogChange((body: { name: string; color: string }) =>
    id === undefined ? api('/categories', { method: 'POST', body }) : api(`/categories/${id}`, { method: 'PUT', body }),
  )

export const useDeleteCategory = (id: number) => useCatalogChange((_: undefined) => api(`/categories/${id}`, { method: 'DELETE' }))
