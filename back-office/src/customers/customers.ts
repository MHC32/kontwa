import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DesignId } from '../cards/designs'
import { api } from '../lib/api'
import { formatHtg, plural } from '../lib/format'

export type CardRule = 'free' | 'sold' | 'purchases' | 'amount'
export type Customer = {
  id: number
  number: number // printed on the card
  fullName: string
  phone: string | null
  points: number
  cardId: number | null
  cardEarned: boolean // earned, whether given or not
  saleCount: number
  spentCents: number
  lastSaleAt: string | null
}
export type CustomerFilter = 'all' | 'with' | 'without' | 'waiting'
export type Progress = {
  rule: CardRule
  earned: boolean
  done: number // purchases, or cents spent
  target: number | null
  productName: string | null
}
export type CustomerTicket = {
  id: number
  code: string
  kind: 'sale' | 'refund'
  status: 'completed' | 'cancelled'
  totalCents: number
  createdAt: string
  storeId: number
  storeName: string
}
export type PointMovement = {
  id: number
  kind: 'earned' | 'spent' | 'refund' | 'cancel' | 'adjust'
  points: number
  balance: number
  reason: string | null
  createdAt: string
  employeeName: string
  ticketId: number | null
}
export const HISTORY = 20 // tickets per page, like the API

export type CustomerDetail = Pick<Customer, 'id' | 'number' | 'fullName' | 'phone' | 'points' | 'saleCount' | 'spentCents'> & {
  note: string | null
  email: string | null
  address: string | null
  createdAt: string
  phoneLinkedAt: string | null
  card: { id: number; cardNumber: string; design: DesignId; status: 'active' | 'blocked'; balanceCents: number } | null
  tickets: CustomerTicket[] // the latest ones
  pointMovements: PointMovement[]
  progress: Progress
}

export const useCustomers = (query: string) =>
  useQuery({
    queryKey: ['customers', query],
    queryFn: () => api<{ customers: Customer[]; total: number; counts: Record<CustomerFilter, number> }>(`/customers?${query}`),
    placeholderData: (previous) => previous,
  })

export const useCustomer = (id: string) => useQuery({ queryKey: ['customer', id], queryFn: () => api<CustomerDetail>(`/customers/${id}`) })

export type CustomerFields = { fullName: string; phone: string; note: string; email: string; address: string }
export function useSaveCustomer(id?: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CustomerFields) =>
      api<{ id: number }>(id === undefined ? '/customers' : `/customers/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
    // The name is on the card and on the receipts too.
    onSettled: () =>
      Promise.all(['customers', 'customer', 'cards', 'card', 'ticket'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

export const useMoreTickets = (id: number) =>
  useMutation({ mutationFn: (before: number) => api<{ tickets: CustomerTicket[] }>(`/customers/${id}/tickets?before=${before}`) })

export function useGivePoints(id: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { points: number; reason: string }) => api(`/customers/${id}/points`, { method: 'POST', body }),
    onSettled: () => Promise.all(['customers', 'customer'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
}

/** What is still missing before the card, in words. */
export function missing({ rule, done, target, productName }: Progress): string {
  if (rule === 'sold') return `La carte s’achète à la caisse : ${productName ?? 'article à choisir'}.`
  if (target === null) return ''
  if (rule === 'amount') return `Encore ${formatHtg(target - done)} d’achats avant la carte.`
  return `Encore ${plural(target - done, 'achat')} avant la carte.`
}
