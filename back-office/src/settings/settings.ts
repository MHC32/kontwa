import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DesignId } from '../cards/designs'
import type { CardRule } from '../customers/customers'
import { api } from '../lib/api'
import type { RoundingRule } from '../lib/format'
import { type ImageChange, saveImage } from '../lib/image'
import type { PaymentMethod } from '../tickets/tickets'

export type StoreMethod = PaymentMethod & { active: boolean; roundingStepCents: number | null; roundingRule: RoundingRule }
export type MethodFields = Pick<StoreMethod, 'name' | 'active' | 'roundingStepCents' | 'roundingRule'>

/** Every method, switched-off ones included; the till's own list is usePaymentMethods. */
export const useStoreMethods = () =>
  useQuery({ queryKey: ['payment-methods', 'all'], queryFn: () => api<{ paymentMethods: StoreMethod[] }>('/store/payment-methods') })

export const useReceipt = () => useQuery({ queryKey: ['receipt'], queryFn: () => api<{ footer: string }>('/settings/receipt') })

function useSettingsChange<T>(key: string | string[], call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => Promise.all([key].flat().map((k) => queryClient.invalidateQueries({ queryKey: [k] }))) })
}

export const useCreateMethod = () =>
  useSettingsChange('payment-methods', (body: { name: string; kind: 'card' | 'other' }) => api('/store/payment-methods', { method: 'POST', body }))

export const useUpdateMethod = (id: number) =>
  useSettingsChange('payment-methods', (body: MethodFields) => api(`/store/payment-methods/${id}`, { method: 'PUT', body }))

export const useSaveReceipt = () => useSettingsChange('receipt', (footer: string) => api('/settings/receipt', { method: 'PUT', body: { footer } }))

export type CardRules = { design: DesignId; pinFromCents: number; pinlessMaxCents: number }
export const useCardRules = () => useQuery({ queryKey: ['card-rules'], queryFn: () => api<CardRules>('/settings/cards') })
export const useSaveCardRules = () => useSettingsChange('card-rules', (body: CardRules) => api('/settings/cards', { method: 'PUT', body }))

export type SavedCardRule = {
  rule: CardRule
  productId: number | null
  productName: string | null
  purchases: number | null
  minCents: number
  amountCents: number | null
}
export const useCardRule = () => useQuery({ queryKey: ['card-rule'], queryFn: () => api<SavedCardRule>('/settings/card-rule') })
export const useSaveCardRule = () =>
  useSettingsChange(['card-rule', 'customer'], (body: { rule: CardRule } & Partial<SavedCardRule>) =>
    api('/settings/card-rule', { method: 'PUT', body }),
  )

/** Read through /me, like everything the menu shows. */
export const useSaveStore = () =>
  useSettingsChange(['me', 'stores'], async ({ name, address, logo }: { name: string; address: string; logo: ImageChange }) => {
    await api('/settings/store', { method: 'PUT', body: { name, address } })
    if (logo !== undefined) await saveImage('/settings/store/logo', logo)
  })

/** `value` is in hundredths of a percent (1000 = 10 %) or in cents. */
export type Discount = { id: number; name: string; kind: 'percent' | 'amount'; value: number; restricted: boolean }
export const useDiscounts = () => useQuery({ queryKey: ['discounts'], queryFn: () => api<{ discounts: Discount[] }>('/discounts') })
export const useSaveDiscount = (id: number | undefined) =>
  useSettingsChange('discounts', (body: Omit<Discount, 'id'>) =>
    api(id === undefined ? '/discounts' : `/discounts/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
  )
export const useDeleteDiscount = () => useSettingsChange('discounts', (id: number) => api(`/discounts/${id}`, { method: 'DELETE' }))

export const useShiftRule = () => useQuery({ queryKey: ['shift-rule'], queryFn: () => api<{ required: boolean }>('/settings/shifts') })
export const useSaveShiftRule = () =>
  useSettingsChange(['shift-rule', 'shifts'], (required: boolean) => api('/settings/shifts', { method: 'PUT', body: { required } }))
