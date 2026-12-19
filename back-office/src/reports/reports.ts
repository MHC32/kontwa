import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'

export type Cut = 'item' | 'category' | 'employee' | 'customer' | 'store' | 'day' | 'hour' | 'payment'
export type Figures = {
  saleCount: number
  netCents: number
  costCents: number
  profitCents: number
  uncostedCents: number
  discountCents: number
  quantity: number
}
/** Payments have no cost: a method is not bought. */
export type ReportRow = Pick<Figures, 'saleCount' | 'netCents'> &
  Partial<Figures> & { key: string | number | null; name: string; soldBy?: 'unit' | 'weight'; photoId?: string | null; commissionCents?: number }

export const useSalesReport = (query: string) =>
  useQuery({
    queryKey: ['reports', query],
    queryFn: () => api<{ total: Figures; rows: ReportRow[] }>(`/reports/sales?${query}`),
    placeholderData: (previous) => previous,
    staleTime: 0, // sales go on while the page is open
  })
