import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Right, TillRight } from '../auth/rights'
import type { DesignId } from '../cards/designs'
import type { CardRule } from '../customers/customers'
import { api } from '../lib/api'
import type { RoundingRule } from '../lib/format'
import { type ImageChange, saveImage } from '../lib/image'
import type { PaperTexts } from '../receipt/paper'
import type { PaymentMethod } from '../tickets/tickets'
import type { Service } from './restaurant'

export type StoreMethod = PaymentMethod & { active: boolean; roundingStepCents: number | null; roundingRule: RoundingRule }
export type MethodFields = Pick<StoreMethod, 'name' | 'active' | 'roundingStepCents' | 'roundingRule'>

/** Every method, switched-off ones included; the till's own list is usePaymentMethods. */
export const useStoreMethods = () =>
  useQuery({ queryKey: ['payment-methods', 'all'], queryFn: () => api<{ paymentMethods: StoreMethod[] }>('/store/payment-methods') })

export const useReceipt = () => useQuery({ queryKey: ['receipt'], queryFn: () => api<PaperTexts>('/settings/receipt') })

function useSettingsChange<T>(key: string | string[], call: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({ mutationFn: call, onSettled: () => Promise.all([key].flat().map((k) => queryClient.invalidateQueries({ queryKey: [k] }))) })
}

export const useCreateMethod = () =>
  useSettingsChange('payment-methods', (body: { name: string; kind: 'card' | 'other' }) => api('/store/payment-methods', { method: 'POST', body }))

export const useUpdateMethod = (id: number) =>
  useSettingsChange('payment-methods', (body: MethodFields) => api(`/store/payment-methods/${id}`, { method: 'PUT', body }))

export type ReceiptFields = Omit<PaperTexts, 'address' | 'phone'>
export const useSaveReceipt = () => useSettingsChange('receipt', (body: ReceiptFields) => api('/settings/receipt', { method: 'PUT', body }))

export const usePointsRate = () => useQuery({ queryKey: ['points-rate'], queryFn: () => api<{ rate: number }>('/settings/points') })
// The first time, every shop gets « Points » among its payments.
export const useSavePointsRate = () =>
  useSettingsChange(['points-rate', 'payment-methods'], (body: { rate: number }) => api('/settings/points', { method: 'PUT', body }))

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
  useSettingsChange(['me', 'stores', 'receipt'], async ({ logo, ...body }: { name: string; address: string; phone: string; logo: ImageChange }) => {
    await api('/settings/store', { method: 'PUT', body })
    if (logo !== undefined) await saveImage('/settings/store/logo', logo)
  })

/** The till's list: what may be given in its shop. */
export type TillDiscount = Omit<Discount, 'storeIds'>
export const useTillDiscounts = () => useQuery({ queryKey: ['discounts', 'till'], queryFn: () => api<{ discounts: TillDiscount[] }>('/discounts') })

/** `value` is in hundredths of a percent (1000 = 10 %) or in cents. `storeIds`: the shops that may give it. */
export type Discount = { id: number; name: string; kind: 'percent' | 'amount'; value: number; restricted: boolean; storeIds: number[] }
export const useDiscounts = () => useQuery({ queryKey: ['discounts'], queryFn: () => api<{ discounts: Discount[] }>('/store/discounts') })
export const useSaveDiscount = (id: number | undefined) =>
  useSettingsChange('discounts', (body: Omit<Discount, 'id'>) =>
    api(id === undefined ? '/discounts' : `/discounts/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
  )
export const useDeleteDiscount = () => useSettingsChange('discounts', (id: number) => api(`/discounts/${id}`, { method: 'DELETE' }))

/** `rate` is in hundredths of a percent, like a discount. */
export type Tax = {
  id: number
  name: string
  rate: number
  included: boolean
  byDefault: boolean
  storeIds: number[]
  services: Service[]
  itemCount: number
}
export const useTaxes = () => useQuery({ queryKey: ['taxes'], queryFn: () => api<{ taxes: Tax[] }>('/taxes') })
export const useSaveTax = (id: number | undefined) =>
  useSettingsChange(['taxes', 'item', 'items'], (body: Omit<Tax, 'id' | 'itemCount'> & { everyItem: boolean }) =>
    api(id === undefined ? '/taxes' : `/taxes/${id}`, { method: id === undefined ? 'POST' : 'PUT', body }),
  )
export const useDeleteTax = () => useSettingsChange(['taxes', 'item', 'items'], (id: number) => api(`/taxes/${id}`, { method: 'DELETE' }))

export type Device = { id: number; name: string; createdAt: string; lastSeenAt: string | null; blocked: boolean; installedBy: string }
export const useDevices = () => useQuery({ queryKey: ['devices'], queryFn: () => api<{ devices: Device[] }>('/devices') })
export const useSaveDevice = (id: number) =>
  useSettingsChange('devices', (body: Pick<Device, 'name' | 'blocked'>) => api(`/devices/${id}`, { method: 'PUT', body }))

export type ChosenRights = { seller: TillRight[]; manager: Right[] }
export const useRights = () => useQuery({ queryKey: ['rights'], queryFn: () => api<ChosenRights>('/settings/rights') })
export const useSaveRights = () => useSettingsChange('rights', (body: ChosenRights) => api('/settings/rights', { method: 'PUT', body }))

export const useShiftRule = () => useQuery({ queryKey: ['shift-rule'], queryFn: () => api<{ required: boolean }>('/settings/shifts') })
export const useSaveShiftRule = () =>
  useSettingsChange(['shift-rule', 'shifts'], (required: boolean) => api('/settings/shifts', { method: 'PUT', body: { required } }))

export type MonCashKeys = { clientId: string; clientSecret: string; mode: 'sandbox' | 'live' }
/** The secret never comes back: only its last 3 characters. */
export type MonCashAccount =
  { connected: false } | { connected: true; mode: MonCashKeys['mode']; secretEnd: string; verifiedAt: string; connectedBy: string }
export const useMonCash = () => useQuery({ queryKey: ['moncash'], queryFn: () => api<MonCashAccount>('/settings/moncash') })
// The tills show or hide their MonCash button with it.
const MONCASH_KEYS = ['moncash', 'payment-methods', 'till']
export function useSaveMonCash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: MonCashKeys) => api<MonCashAccount>('/settings/moncash', { method: 'PUT', body }),
    onSettled: () => Promise.all(MONCASH_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
    gcTime: 0, // the typed secret is in its variables: not kept once the screen is done with it
  })
}
export const useCutMonCash = () => useSettingsChange(MONCASH_KEYS, () => api('/settings/moncash', { method: 'DELETE' }))
