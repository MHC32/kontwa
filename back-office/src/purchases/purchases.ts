import { useQuery } from '@tanstack/react-query'
import { useCatalogChange } from '../catalog/catalog'
import { api } from '../lib/api'
import { formatHtg, formatQuantity } from '../lib/format'

export type Supplier = {
  id: number
  name: string
  phone: string | null
  note: string | null
  archived: boolean
  openCount: number
  boughtCents: number
  lastDeliveryAt: string | null
}
/** An item as this supplier last delivered it. `suggestedPacks` is 0 when the shelf is full enough. */
export type SupplierItem = {
  productId: number
  name: string
  soldBy: 'unit' | 'weight'
  photoId: string | null
  stock: number
  packSize: number
  packCostCents: number
  suggestedPacks: number
}
export type OrderLine = {
  productId: number
  name: string
  soldBy: 'unit' | 'weight'
  photoId: string | null
  packs: number
  packSize: number
  packCostCents: number
  receivedPacks: number
}
export type OrderRow = {
  id: number
  status: 'draft' | 'ordered' | 'closed' | 'cancelled'
  note: string | null
  expectedOn: string | null
  createdAt: string
  orderedAt: string | null
  closedAt: string | null
  supplierId: number
  supplierName: string
  supplierPhone: string | null
  createdBy: string
  itemCount: number
  totalCents: number
  partlyReceived: boolean
}
/** Transport, customs: paid to somebody else, but part of what the goods cost. */
export type ExtraCost = { label: string; amountCents: number }
export type Delivery = { id: number; createdAt: string; createdBy: string; totalCents: number; costs: ExtraCost[] }
export type Order = OrderRow & { items: OrderLine[]; receipts: Delivery[] }

export const useSuppliers = () => useQuery({ queryKey: ['suppliers'], queryFn: () => api<{ suppliers: Supplier[] }>('/suppliers') })
export const useSupplierItems = (id: number) =>
  useQuery({ queryKey: ['suppliers', id, 'items'], queryFn: () => api<{ items: SupplierItem[] }>(`/suppliers/${id}/items`), enabled: id > 0 })
export const useOrders = () => useQuery({ queryKey: ['orders'], queryFn: () => api<{ orders: OrderRow[] }>('/purchase-orders') })
export const useOrder = (id: string | undefined) =>
  useQuery({ queryKey: ['orders', id], queryFn: () => api<Order>(`/purchase-orders/${id}`), enabled: id !== undefined })

// A delivery changes the stock and the cost of the items, so purchases refresh with the catalog.
export const useSaveSupplier = (id: number | undefined) =>
  useCatalogChange((body: { name: string; phone: string; note: string }) =>
    id === undefined ? api('/suppliers', { method: 'POST', body }) : api(`/suppliers/${id}`, { method: 'PUT', body }),
  )
export const useArchiveSupplier = (id: number) =>
  useCatalogChange((archived: boolean) => api(`/suppliers/${id}/archived`, { method: 'PUT', body: { archived } }))

type OrderToSave = {
  clientId: string
  supplierId: number
  note: string
  expectedOn: string | null
  items: Array<{ productId: number; packs: number; packSize: number; packCostCents: number }>
}
export const useSaveOrder = (id: number | undefined) =>
  useCatalogChange((body: OrderToSave) =>
    api<{ id: number }>(id === undefined ? '/purchase-orders' : `/purchase-orders/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
  )
export const useOrderAction = (id: number) =>
  useCatalogChange((action: 'order' | 'close') => api(`/purchase-orders/${id}/${action}`, { method: 'POST' }))
export const useReceive = (id: number) =>
  useCatalogChange((body: { clientId: string; items: Array<{ productId: number; packs: number; packCostCents: number }>; costs: ExtraCost[] }) =>
    api(`/purchase-orders/${id}/receive`, { method: 'POST', body }),
  )

/** "5 × 24" for cases, "5" when each piece comes alone. */
export const packsText = (packs: number, size: number, soldBy: 'unit' | 'weight') =>
  size === 1 && soldBy === 'unit' ? String(packs) : `${packs} × ${formatQuantity(size)}${soldBy === 'weight' ? ' kg' : ''}`

/** The order as a message: most suppliers here take orders on WhatsApp. Opens it already written; the person sends it. */
export function whatsappLink(order: Order, storeName: string): string {
  const lines = order.items.map((i) => `- ${i.name} : ${packsText(i.packs, i.packSize, i.soldBy)}`)
  const text = [`Bonjour, commande n° ${order.id} pour ${storeName} :`, ...lines, `Total prévu : ${formatHtg(order.totalCents)}`, order.note ?? '']
  return `https://wa.me/${order.supplierPhone?.replace('+', '') ?? ''}?text=${encodeURIComponent(text.filter(Boolean).join('\n'))}`
}
