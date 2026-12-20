import { useQuery } from '@tanstack/react-query'
import { useCatalogChange } from '../catalog/catalog'
import { api } from '../lib/api'

export type Movement = {
  id: number
  productId: number
  name: string
  soldBy: 'unit' | 'weight'
  photoId: string | null
  quantity: number
  stockAfter: number
  reason: keyof typeof REASON_WORDS
  note: string | null
  employeeName: string | null
  createdAt: string
  day: string
  ticketId: number | null
  transferId: number | null
  countId: number | null
  otherStore: string | null
  orderId: number | null
  supplierName: string | null
}

export const REASON_WORDS = {
  initial: 'Stock de départ',
  sale: 'Vente',
  refund: 'Remboursement',
  cancel: 'Vente annulée',
  receipt: 'Livraison',
  loss: 'Perte',
  breakage: 'Casse',
  count: 'Inventaire',
  production: 'Production',
  transfer_out: 'Transfert envoyé',
  transfer_in: 'Transfert reçu',
  transfer_cancel: 'Transfert annulé',
}

export type Transfer = {
  id: number
  status: 'sent' | 'received' | 'cancelled'
  note: string | null
  createdAt: string
  closedAt: string | null
  createdBy: string
  closedBy: string | null
  from: { id: number; name: string; logoId: string | null }
  to: { id: number; name: string; logoId: string | null }
}
export type TransferItem = { productId: number; name: string; soldBy: 'unit' | 'weight'; photoId: string | null; quantity: number }

export type Count = {
  id: number
  label: string
  status: 'open' | 'closed' | 'cancelled'
  createdAt: string
  closedAt: string | null
  createdBy: string
  progress: { counted: number; total: number; gaps: number; gapCents: number }
}
export type CountItem = {
  productId: number
  name: string
  soldBy: 'unit' | 'weight'
  photoId: string | null
  categoryName: string | null
  stock: number
  expected: number | null
  counted: number | null
}

const useStock = <T>(path: string) =>
  useQuery({ queryKey: ['stock', path], queryFn: () => api<T>(`/stock/${path}`), placeholderData: (previous) => previous })

export const useMovements = (filters: string) =>
  useStock<{ movements: Movement[]; total: number; productName: string | null }>(`movements?${filters}`)
export const useStockValue = () => useStock<{ costCents: number; retailCents: number; uncostedCount: number; toReceiveCount: number }>('value')
export const useTransfers = () => useStock<{ transfers: Array<Transfer & { itemCount: number }> }>('transfers')
export const useTransfer = (id: string) => useStock<Transfer & { items: TransferItem[] }>(`transfers/${id}`)
export const useDestinations = () => useStock<{ stores: Array<{ id: number; name: string }> }>('destinations')
export const useCounts = () => useStock<{ counts: Count[] }>('counts')
export const useCount = (id: string) => useStock<Count & { items: CountItem[] | null }>(`counts/${id}`)

type NewTransfer = { clientId: string; toStoreId: number; note?: string; items: Array<{ productId: number; quantity: number }> }
export const useSendTransfer = () => useCatalogChange((body: NewTransfer) => api<{ id: number }>('/stock/transfers', { method: 'POST', body }))
export const useCloseTransfer = (id: number) =>
  useCatalogChange((how: 'receive' | 'cancel') => api(`/stock/transfers/${id}/${how}`, { method: 'POST' }))

export const useStartCount = () =>
  useCatalogChange((body: { categoryId?: number; supplierId?: number }) => api<{ id: number }>('/stock/counts', { method: 'POST', body }))

/** `undo` takes apart what was made: the components go back on their shelves. */
export const useProduce = () =>
  useCatalogChange((body: { clientId: string; productId: number; quantity: number; undo: boolean }) =>
    api<{ stock: number }>('/stock/productions', { method: 'POST', body }),
  )
export const useCountLine = (id: number, productId: number) =>
  useCatalogChange((counted: number | null) => api(`/stock/counts/${id}/items/${productId}`, { method: 'PUT', body: { counted } }))
export const useCloseCount = (id: number) => useCatalogChange((how: 'close' | 'cancel') => api(`/stock/counts/${id}/${how}`, { method: 'POST' }))
