import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { cashDue, type Line, type Method, totals } from '../../../shared/basket'
import { ApiError, api, isOffline, onOffline } from './api'
import type { Sale, SaleBody } from './checkout'
import { useSession } from './session'

// What the till does without a connection, as the web till does (back-office/src/till/offline.ts): it sells what is
// paid in cash, keeps those sales in SQLite, and sends them when the network is back. Each one keeps the id it was
// first sent under, so the API never records it twice.

/** A sale kept on the phone. `refused`: the API's clear no, for someone to settle; it is kept all the same. */
export type Waiting = {
  seq: number
  clientId: string
  storeId: number
  body: SaleBody & { offline: { soldAt: string; employeeId: number; totalCents: number } }
  refused: string | null
}

// ponytail: tables made once, never changed; a PRAGMA user_version step the day a column moves.
let opened: SQLiteDatabase | null = null
function db() {
  if (opened) return opened
  opened = openDatabaseSync('kontwa.db')
  opened.execSync(`
    CREATE TABLE IF NOT EXISTS waiting (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL UNIQUE,
      store_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      refused TEXT
    );
    CREATE TABLE IF NOT EXISTS copies (
      store_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (store_id, path)
    );`)
  return opened
}

// ---- What the API last answered, for the day it does not answer.

/** No answer from the API: no network, or a server in front of it saying that it is down. */
export const isCut = (error: unknown) => error instanceof ApiError && [0, 502, 503, 504].includes(error.status)

/** Asks the API and keeps its answer; without a connection, gives the one kept last time. */
export async function remembered<T>(storeId: number, path: string, ask: () => Promise<T>): Promise<T> {
  try {
    const answer = await ask()
    try {
      db().runSync('INSERT OR REPLACE INTO copies (store_id, path, json) VALUES (?, ?, ?)', [storeId, path, JSON.stringify(answer)])
    } catch {
      // A copy that cannot be written only matters the day the network is gone.
    }
    return answer
  } catch (error) {
    const kept = isCut(error) ? recall<T>(storeId, path) : null
    if (kept === null) throw error
    return kept
  }
}
export function recall<T>(storeId: number, path: string): T | null {
  const row = db().getFirstSync<{ json: string }>('SELECT json FROM copies WHERE store_id = ? AND path = ?', [storeId, path])
  return row ? (JSON.parse(row.json) as T) : null
}

// ---- The sales waiting for the network.

// ponytail: the table is read at each render of a screen that shows it; tens of rows at most. A version counter if it grows.
let seen = ''
let snapshot: Waiting[] = []
/** The same array as long as nothing moved: React compares it to know when to draw again. */
export function waitingNow() {
  const rows = db().getAllSync<{ seq: number; client_id: string; store_id: number; body: string; refused: string | null }>(
    'SELECT seq, client_id, store_id, body, refused FROM waiting ORDER BY seq',
  )
  const text = JSON.stringify(rows)
  if (text !== seen) {
    seen = text
    snapshot = rows.map((r) => ({ seq: r.seq, clientId: r.client_id, storeId: r.store_id, body: JSON.parse(r.body), refused: r.refused }))
  }
  return snapshot
}
const listeners = new Set<() => void>()
const changed = () => {
  for (const listen of listeners) listen()
}
function subscribe(listen: () => void) {
  listeners.add(listen)
  return () => void listeners.delete(listen)
}

/** Takes one sale off the phone for good. Only for someone who has settled it by hand. */
export function forget(clientId: string) {
  db().runSync('DELETE FROM waiting WHERE client_id = ?', [clientId])
  changed()
}

/** The same code as the API gives (api/src/routes/tickets.ts): the receipt in the customer's hand stays true. */
export const offlineCode = (clientId: string) => `HC${clientId.replaceAll('-', '').slice(0, 10).toUpperCase()}`

/** Why this sale must wait for the network, or null when it can be made without. */
export function needsNetwork(body: SaleBody): string | null {
  if (body.payments.every((p) => 'tenderedCents' in p)) return null
  return 'Sans connexion, encaissez en espèces : la carte Kontwa, MonCash, les points et le téléphone du client ont besoin du réseau.'
}
export const NEEDS_NETWORK = needsNetwork({ clientId: '', items: [], payments: [{ methodId: 0, amountCents: 1, cardToken: '' }] })!

/**
 * Writes the sale down on the phone and gives what the receipt needs, as the API would have answered.
 * Throws when SQLite refuses: a sale is never said to be kept when it is not.
 */
export function keepSale(body: SaleBody, lines: Line[], methods: Method[], seller: { id: number; storeId: number }): Sale {
  const { total, lines: priced } = totals({ lines, discounts: [] })
  const soldAt = new Date().toISOString()
  // The price shown to the customer goes with it: the shop may change it before the sale leaves.
  const items = body.items.map((item, i) => ({ ...item, unitPriceCents: lines[i]!.unitPriceCents }))
  const kept = { ...body, items, offline: { soldAt, employeeId: seller.id, totalCents: total } }
  // The phone takes cash in one payment: what is due once rounded, and the change. Worked out before anything is written.
  const payments = body.payments.map((p) => {
    const method = methods.find((m) => m.id === p.methodId)
    if (!method) throw new Error(`Unknown payment method ${p.methodId}`)
    return { name: method.name, amountCents: cashDue(total, method), tenderedCents: 'tenderedCents' in p ? p.tenderedCents : 0 }
  })
  const database = db()
  // The same id twice (a double tap) is one sale: the first one written stays.
  database.runSync('INSERT INTO waiting (client_id, store_id, body) VALUES (?, ?, ?) ON CONFLICT (client_id) DO NOTHING', [
    body.clientId,
    seller.storeId,
    JSON.stringify(kept),
  ])
  const { seq } = database.getFirstSync<{ seq: number }>('SELECT seq FROM waiting WHERE client_id = ?', [body.clientId])!
  changed()

  return {
    id: -seq, // never an id of the API, and one per sale: the receipt prints by itself once for each
    code: offlineCode(body.clientId),
    createdAt: soldAt,
    totalCents: total,
    changeCents: payments.reduce((sum, p) => sum + p.tenderedCents - p.amountCents, 0),
    items: priced.map((l, i) => ({ lineId: i, name: l.item.name, quantity: l.quantity, lineTotalCents: l.grossCents - l.offCents })),
    payments,
    waiting: true,
  }
}

/** Worth trying again later: no network, a busy or tired server, or a session to open again. Anything else is a clear no. */
const later = (error: unknown) =>
  !(error instanceof ApiError) || isCut(error) || error.status >= 500 || [401, 408, 429].includes(error.status) || error.code.startsWith('device_')

let sending = false
/**
 * One at a time, oldest first, with the token of whoever sells now: the API keeps the seller who made each sale.
 * A sale leaves the phone only once the API has it: recorded now, or already (its answer was lost).
 * Stops at the first sign that the network or the session is gone.
 */
export async function sendWaiting(storeId: number, token: string): Promise<{ sent: number; refused: Waiting[]; expired: boolean }> {
  const result = { sent: 0, refused: [] as Waiting[], expired: false }
  if (sending) return result
  sending = true
  try {
    for (const sale of waitingNow().filter((w) => w.storeId === storeId)) {
      try {
        await api<Sale>('/tickets', { method: 'POST', body: sale.body, token, timeoutMs: 20_000 })
        forget(sale.clientId)
        result.sent++
      } catch (error) {
        if (later(error)) {
          result.expired = error instanceof ApiError && (error.status === 401 || error.code.startsWith('device_'))
          break
        }
        // Kept, with the reason, for someone to settle. The next ones still leave.
        const reason = (error as Error).message
        db().runSync('UPDATE waiting SET refused = ? WHERE client_id = ?', [reason, sale.clientId])
        changed()
        if (sale.refused === null) result.refused.push({ ...sale, refused: reason })
      }
    }
    return result
  } finally {
    sending = false
  }
}

/**
 * The sales of this shop still on the phone, for the screens that show them. `pending`: the ones still to send.
 * `offline`: the API did not answer the last call.
 */
export function useWaiting() {
  const storeId = useSession().till?.storeId
  const all = useSyncExternalStore(subscribe, waitingNow)
  const offline = useSyncExternalStore(onOffline, isOffline)
  const waiting = all.filter((w) => w.storeId === storeId)
  const refused = waiting.filter((w) => w.refused !== null)
  return { waiting, refused, pending: waiting.length - refused.length, offline }
}

/** What still holds the till: sales set aside do not, they stay on the phone, listed. */
export const holdsTill = (pending: number) =>
  pending > 1
    ? `${pending} ventes faites sans réseau n’ont pas encore été envoyées. Elles partent dès que le réseau revient.`
    : 'Une vente faite sans réseau n’a pas encore été envoyée. Elle part dès que le réseau revient.'

/** Sends what waits now. Answers how many of this shop's sales are still to send. */
export function useSendWaiting() {
  const { till, shift, start } = useSession()
  const queryClient = useQueryClient()
  const storeId = till?.storeId
  const token = shift?.token
  const send = useCallback(async () => {
    if (!storeId || !token) return null
    // A sale refused now is not said here: it stays listed, and the shelf's band shows it (screens 15 and 16).
    const { sent, expired } = await sendWaiting(storeId, token)
    if (expired) {
      // As a sale does: the next PIN opens a session, and the sales leave with it.
      start(null)
      router.replace('/vendeur/pin')
    }
    if (sent) for (const queryKey of [['products'], ['drawer'], ['shelf']]) void queryClient.invalidateQueries({ queryKey })
    return waitingNow().filter((w) => w.storeId === storeId && w.refused === null).length
  }, [storeId, token, start, queryClient])
  return { send, ...useWaiting() }
}

/**
 * For the seller's screens, once: sends when a seller signs in, when the app comes back to the front, and every 30 s
 * while something waits. Without network and nothing to send, asks for the shelf as often: the band goes once it answers.
 */
export function useAutoSend() {
  const { send, pending, offline } = useSendWaiting()
  const queryClient = useQueryClient()
  const some = pending > 0
  useEffect(() => {
    if (some || !offline) return
    const timer = setInterval(() => void queryClient.invalidateQueries({ queryKey: ['shelf'] }), 30_000)
    return () => clearInterval(timer)
  }, [some, offline, queryClient])
  useEffect(() => {
    if (!some) return
    void send()
    const timer = setInterval(send, 30_000)
    const front = AppState.addEventListener('change', (state) => state === 'active' && void send())
    return () => {
      clearInterval(timer)
      front.remove()
    }
  }, [some, send])
}
