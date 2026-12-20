import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'

export type Cut = 'item' | 'category' | 'employee' | 'customer' | 'store' | 'day' | 'hour' | 'service' | 'payment' | 'discount' | 'tax' | 'option'
export type Figures = {
  saleCount: number
  netCents: number
  costCents: number
  profitCents: number
  uncostedCents: number
  discountCents: number
  quantity: number
}
/** Payments, discounts, taxes and extras have no profit. `baseCents`: the sales a tax was counted on. */
export type ReportRow = Pick<Figures, 'saleCount' | 'netCents'> &
  Partial<Figures> & {
    key: string | number | null
    name: string
    soldBy?: 'unit' | 'weight'
    photoId?: string | null
    commissionCents?: number
    baseCents?: number
  }

export const useSalesReport = (query: string) =>
  useQuery({
    queryKey: ['reports', query],
    queryFn: () => api<{ total: Figures; rows: ReportRow[] }>(`/reports/sales?${query}`),
    // Old figures stay on screen while the next period loads, but not old rows of another cut:
    // a product name read as a day breaks the page.
    placeholderData: (previous, before) =>
      new URLSearchParams(String(before?.queryKey[1])).get('by') === new URLSearchParams(query).get('by') ? previous : undefined,
    staleTime: 0, // sales go on while the page is open
  })
