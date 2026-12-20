import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'

export type Totals = {
  from: string
  to: string
  grossCents: number
  refundedCents: number
  netCents: number
  costCents: number
  profitCents: number
  uncostedCents: number
  saleCount: number
  refundCount: number
  cancelledCount: number
  averageSaleCents: number
}

export type Summary = {
  current: Totals
  previous: Totals
  payments: Array<{
    methodId: number
    name: string
    kind: 'cash' | 'card' | 'mobile' | 'store_card' | 'points' | 'other'
    amountCents: number
    count: number
  }>
  series: { granularity: 'hour' | 'day'; points: Array<{ label: string; netCents: number }> }
  topProducts: Array<{ productId: number; name: string; quantity: number; netCents: number; photoId: string | null }>
  stockAlerts: Array<{
    productId: number
    storeId: number
    storeName: string
    name: string
    stock: number
    lowStockAt: number | null
    photoId: string | null
  }>
}

/** `scope`: one shop or all, one seller or the team. */
export const useSummary = (from: string, to: string, scope: string) =>
  useQuery({
    queryKey: ['summary', from, to, scope],
    queryFn: () => api<Summary>(`/reports/summary?from=${from}&to=${to}${scope && `&${scope}`}`),
    placeholderData: (previous) => previous, // keep the last figures on screen while the next period loads
  })
