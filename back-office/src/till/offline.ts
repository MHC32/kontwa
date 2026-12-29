import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { ApiError, api } from '../lib/api'
import type { Seller } from './device'
import { type Basket, cashDue, linePrice, type Method, type Payment, type Product, type Sale, type SaleBody, totals } from './till'

// What the till does without a connection: it sells what is paid in cash, keeps those sales on the device, and sends
// them when the network is back. Each one keeps the id it was first sent under, so none can be recorded twice.

export type Waiting = {
  storeId: number
  body: Omit<SaleBody, 'approverPin'> & { offline: { soldAt: string; employeeId: number; totalCents: number } }
  refused?: string // the API's answer: someone has to look at it
}

const KEY = 'kontwa-till-waiting'
const CHANGED = 'till-waiting'
const read = () => {
  try {
    return localStorage.getItem(KEY) ?? '[]'
  } catch {
    return '[]'
  }
}
const list = () => JSON.parse(read()) as Waiting[]
/** Throws when the device refuses: a sale is never said to be kept when it is not. */
function write(next: Waiting[]) {
  localStorage.setItem(KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(CHANGED))
}
function subscribe(listen: () => void) {
  window.addEventListener(CHANGED, listen)
  window.addEventListener('storage', listen) // another tab of the same till
  return () => {
    window.removeEventListener(CHANGED, listen)
    window.removeEventListener('storage', listen)
  }
}
export const useWaiting = (storeId: number) => (JSON.parse(useSyncExternalStore(subscribe, read)) as Waiting[]).filter((w) => w.storeId === storeId)
export const forget = (clientId: string) => write(list().filter((w) => w.body.clientId !== clientId))

/** The same code as the API gives (routes/tickets.ts): the receipt in the customer's hand stays true. */
export const offlineCode = (clientId: string) => `HC${clientId.replaceAll('-', '').slice(0, 10).toUpperCase()}`

/** Cash, or a terminal that is not ours: no balance to check, nobody to ask. */
const alone = (p: Payment) => 'tenderedCents' in p || ('amountCents' in p && !p.cardToken)
/** No answer from the API: no network, or a server in front of it saying that it is down. */
export const isCut = (error: unknown) => error instanceof ApiError && [0, 502, 503, 504].includes(error.status)
/** Why this sale must wait for the network, or null when it can be made without. */
export function needsNetwork(body: SaleBody): string | null {
  if (!body.payments.every(alone)) return 'Sans connexion, encaissez en espèces : la carte du magasin, MonCash et les points ont besoin du réseau.'
  if (body.approverPin) return 'Sans connexion, un responsable ne peut pas donner son accord : attendez le réseau, ou retirez la remise.'
  return null
}

/** The lines of a basket as a receipt shows them. */
export const paperItems = (lines: ReturnType<typeof totals>['lines']) =>
  lines.map((l, i) => ({
    lineId: i,
    name: l.item.name,
    options: l.options,
    note: l.note || null,
    quantity: l.quantity,
    soldBy: l.item.soldBy,
    unitPriceCents: linePrice(l),
    lineTotalCents: l.grossCents - l.offCents,
    discountCents: l.offCents,
  }))

/** Writes the sale down on the device and gives what the receipt needs, as the API would have answered. */
export function keepSale(basket: Basket, body: SaleBody, methods: Method[], seller: Seller, storeId: number): Sale {
  const { offs, lines, taxes, total } = totals(basket)
  const soldAt = new Date().toISOString()
  const { approverPin: _, ...rest } = body
  // The price shown to the customer goes with it: the shop may have changed it meanwhile.
  const items = body.items.map((item, i) => ({ ...item, unitPriceCents: basket.lines[i]!.unitPriceCents }))
  const kept: Waiting = { storeId, body: { ...rest, items, offline: { soldAt, employeeId: seller.id, totalCents: total } } }
  write([...list().filter((w) => w.body.clientId !== body.clientId), kept])

  let left = total
  const payments = body.payments.map((p) => {
    const method = methods.find((m) => m.id === p.methodId)!
    const cash = 'tenderedCents' in p
    const amountCents = cash ? cashDue(left, method) : 'amountCents' in p ? p.amountCents : 0
    const rounding = cash ? amountCents - left : 0
    left -= amountCents - rounding
    return { name: method.name, kind: method.kind, amountCents, tenderedCents: cash ? p.tenderedCents : null, card: null, rounding }
  })
  return {
    id: 0,
    code: offlineCode(body.clientId),
    createdAt: soldAt,
    totalCents: total,
    roundingCents: payments.reduce((sum, p) => sum + p.rounding, 0),
    changeCents: payments.reduce((sum, p) => sum + (p.tenderedCents === null ? 0 : p.tenderedCents - p.amountCents), 0),
    discounts: offs,
    note: basket.note.trim() || null,
    service: basket.service,
    orderName: basket.open?.name ?? null,
    customer: basket.buyer && { id: basket.buyer.id, name: basket.buyer.fullName, phone: basket.buyer.phone },
    taxes,
    items: paperItems(lines),
    payments,
    waiting: true,
  }
}

let sending = false
/** One at a time, oldest first. Stops at the first sign that the network, or the session, is gone. */
export async function sendWaiting(storeId: number): Promise<number> {
  if (sending) return 0
  sending = true
  let sent = 0
  try {
    for (const sale of list().filter((w) => w.storeId === storeId)) {
      try {
        await api('/tickets', { method: 'POST', body: sale.body, timeoutMs: 20_000 })
        forget(sale.body.clientId)
        sent++
      } catch (error) {
        if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500 || error.status === 401 || error.code === 'device_blocked')
          break
        // A clear no: kept, with the reason, for someone to settle. The next ones still leave.
        write(list().map((w) => (w.body.clientId === sale.body.clientId ? { ...w, refused: error.message } : w)))
      }
    }
  } finally {
    sending = false
  }
  return sent
}

/** Tries when the till opens, when the network comes back, and every half minute while something waits. */
export function useSendWaiting(storeId: number) {
  const queryClient = useQueryClient()
  const pending = useWaiting(storeId).some((w) => !w.refused)
  const send = useCallback(async () => {
    if (!(await sendWaiting(storeId))) return
    for (const queryKey of [['till', 'products'], ['shifts'], ['till', 'tickets']]) queryClient.invalidateQueries({ queryKey })
  }, [queryClient, storeId])
  useEffect(() => {
    if (!pending) return
    send()
    const timer = setInterval(send, 30_000)
    window.addEventListener('online', send)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', send)
    }
  }, [pending, send])
  return send
}

/** The whole shelf, asked once in a while so a copy is there the day the network is not. */
export const SHELF = '/products?limit=5000'
/** The search of the API, on that copy. */
export function searchShelf(
  products: Product[],
  { search, categoryId, favorite = false }: { search: string; categoryId: number | null; favorite?: boolean },
) {
  const text = search.toLowerCase()
  return products.filter(
    (p) =>
      (!text || p.name.toLowerCase().includes(text) || p.barcode === search) &&
      (categoryId === null || p.categoryId === categoryId) &&
      (!favorite || p.favorite),
  )
}

/** The pages and the data of the till, kept by the browser. Only for the built app: in development it would serve old code. */
export async function startWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/caisse-sw.js', { scope: '/caisse/' })
    await navigator.serviceWorker.ready
    await document.fonts.ready
    // What this very page was made of came before the worker did: kept now, or the first visit would not count.
    // ponytail: the files of older versions stay there; a few hundred kB each, emptied when that ever matters.
    const files = performance.getEntriesByType('resource').map((r) => new URL(r.name))
    const built = files.filter((f) => f.origin === location.origin && f.pathname.startsWith('/assets/')).map((f) => f.pathname)
    const shell = await caches.open('kontwa-till-shell')
    await shell.addAll(['/caisse/', ...new Set(built)])
  } catch {
    // The till works the same, with a connection.
  }
}
export const forgetShop = () => {
  if ('caches' in window) caches.delete('kontwa-till-data').catch(() => {})
}
