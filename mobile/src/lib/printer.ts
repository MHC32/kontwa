import { useSyncExternalStore } from 'react'
import { imageUrl } from './api'
import { receiptBytes } from './escpos'
import { hardware, mayUseBluetooth } from './hardware'
import type { Paper } from './receipt'
import { readPrinter, type SavedPrinter, savePrinter } from './saved'

// One printer for the whole app, and one Bluetooth line to it: its state lives here, not in a screen.

type State = { printer: SavedPrinter | null; connected: boolean }
let state: State = { printer: null, connected: false }
const listeners = new Set<() => void>()
const set = (change: Partial<State>) => {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const usePrinter = () => useSyncExternalStore(subscribe, () => state)
hardware?.addListener('onPrinter', ({ connected }) => set({ connected }))

const SAID: Record<string, string> = {
  BLUETOOTH_OFF: 'Le Bluetooth est éteint. Allumez-le, puis réessayez.',
  PRINTER_UNREACHABLE: 'L’imprimante ne répond pas. Vérifiez qu’elle est allumée et proche.',
}
export const printerError = (error: unknown) => SAID[(error as { code?: string } | null)?.code ?? ''] ?? 'L’impression a échoué. Réessayez.'

/** The printer chosen last time, connected before the first receipt needs it. Silent: no printer never stops a sale. */
export async function wakePrinter(): Promise<void> {
  const printer = await readPrinter()
  set({ printer })
  if (!printer || !hardware || !(await mayUseBluetooth())) return
  await hardware.connectPrinter(printer.address).catch(() => {})
}

/** What Android knows already: a new printer is paired in the phone's Bluetooth settings, with its own code. */
export async function pairedPrinters(): Promise<SavedPrinter[]> {
  if (!hardware) return []
  if (!(await mayUseBluetooth())) throw new Error('Autorisez Kontwa à utiliser le Bluetooth dans les réglages du téléphone.')
  try {
    return hardware.pairedDevices()
  } catch (error) {
    throw new Error(printerError(error))
  }
}

export async function choosePrinter(printer: SavedPrinter | null): Promise<void> {
  await hardware?.forgetPrinter()
  set({ connected: false })
  if (printer) {
    await hardware?.connectPrinter(printer.address).catch((error) => {
      throw new Error(printerError(error))
    })
  }
  await savePrinter(printer)
  set({ printer })
}

const LOGO_DOTS = 160 // about 2 cm
const logos = new Map<string, Uint8Array>()
/** The logo already in dots. Without it, the receipt is printed all the same. */
async function logoBytes(id: string): Promise<Uint8Array | null> {
  const known = logos.get(id)
  if (known || !hardware) return known ?? null
  try {
    const bytes = await hardware.rasterImage(imageUrl(id), LOGO_DOTS)
    logos.set(id, bytes)
    return bytes
  } catch {
    return null
  }
}

export async function printPaper(paper: Paper, logoId: string | null): Promise<void> {
  if (!state.printer || !hardware) throw new Error('Aucune imprimante choisie.')
  const logo = logoId ? await logoBytes(logoId) : null
  try {
    await hardware.print(state.printer.address, receiptBytes(paper, logo))
  } catch (error) {
    throw new Error(printerError(error))
  }
}
