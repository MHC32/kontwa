import * as Printer from 'expo-escpos-printer'
import { type PrinterErrorCode, printerErrorCode, type Raster } from 'expo-escpos-printer'
import { useSyncExternalStore } from 'react'
import { Alert } from 'react-native'
import { imageUrl } from './api'
import { drawerBytes, printJob, receiptBytes } from './escpos'
import type { Paper } from './receipt'
import {
  type DrawerMoment,
  PRINTER_DEFAULTS,
  type PrinterSettings,
  readPrinter,
  readPrinterSettings,
  type SavedPrinter,
  savePrinter,
  savePrinterSettings,
} from './saved'

// One printer for the whole app, and one Bluetooth line to it: its state lives here, not in a screen.

type State = { printer: SavedPrinter | null; connected: boolean; settings: PrinterSettings }
let state: State = { printer: null, connected: false, settings: PRINTER_DEFAULTS }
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
const isOurs = (address: string | null) => !!address && address === state.printer?.address
Printer.addConnectionListener(({ address, connected }) => set({ connected: connected && isOurs(address) }))

/** What the seller reads, for every code the printer module can give. */
const SAID: Record<PrinterErrorCode, string> = {
  UNSUPPORTED: 'Ce téléphone ne peut pas imprimer en Bluetooth.',
  BLUETOOTH_UNAVAILABLE: 'Ce téléphone n’a pas de Bluetooth.',
  BLUETOOTH_OFF: 'Le Bluetooth est éteint. Allumez-le, puis réessayez.',
  PERMISSION_DENIED: 'Kontwa n’a pas accès au Bluetooth. Autorisez « Appareils à proximité » dans les réglages du téléphone.',
  INVALID_ADDRESS: 'Cette imprimante n’est plus reconnue. Choisissez-la de nouveau dans la liste.',
  CONNECT_TIMEOUT: 'L’imprimante ne répond pas. Vérifiez qu’elle est allumée, proche, et libre d’un autre téléphone.',
  PRINTER_UNREACHABLE: 'L’imprimante ne répond pas. Vérifiez qu’elle est allumée et proche.',
  WRITE_FAILED: 'Rien n’a été imprimé. Réessayez.',
  PARTIAL_WRITE: 'L’impression s’est coupée en route. Regardez le papier avant de réimprimer.',
  IMAGE_INVALID: 'Le logo n’a pas pu être lu.',
}
export const printerError = (error: unknown) => {
  const code = printerErrorCode(error)
  return code ? SAID[code] : 'L’impression a échoué. Réessayez.'
}
const failed = (error: unknown) => new Error(printerError(error))

/** Android 12 and later ask the person before an app speaks to a Bluetooth device ("Appareils à proximité"). */
const mayUseBluetooth = async () => Printer.isSupported() && (await Printer.requestPermissionsAsync()).granted

/**
 * The printer chosen last time and its settings, published together so that no receipt goes out with the defaults,
 * then connected before the first receipt needs it. Silent: no printer never stops a sale.
 */
export async function wakePrinter(): Promise<void> {
  const [printer, settings] = await Promise.all([readPrinter(), readPrinterSettings()])
  set({ printer, settings, connected: false })
  if (!printer || !(await mayUseBluetooth().catch(() => false))) return
  await Printer.connect(printer.address).catch(() => {})
  set({ connected: isOurs(Printer.connectedAddress()) })
}

/** What Android knows already, printers first: a new printer is paired in the phone's Bluetooth settings, with its own code. */
export async function pairedPrinters(): Promise<SavedPrinter[]> {
  if (!Printer.isSupported()) return []
  if (!(await mayUseBluetooth())) throw new Error(SAID.PERMISSION_DENIED)
  try {
    const devices = await Printer.pairedDevices()
    return devices.sort((a, b) => Number(b.likelyPrinter) - Number(a.likelyPrinter)).map(({ address, name }) => ({ address, name }))
  } catch (error) {
    throw failed(error)
  }
}

export async function choosePrinter(printer: SavedPrinter | null): Promise<void> {
  await Printer.disconnect()
  set({ connected: false })
  if (printer) await Printer.connect(printer.address).catch((error) => Promise.reject(failed(error)))
  await savePrinter(printer)
  // The line's own event came while the old printer was still the chosen one: ask it again.
  set({ printer, connected: !!printer && Printer.connectedAddress() === printer.address })
}

/** Kept on the phone at once: the next receipt already follows it. */
export async function changePrinterSettings(change: Partial<PrinterSettings>): Promise<void> {
  const settings = { ...state.settings, ...change }
  set({ settings })
  await savePrinterSettings(settings)
}

const LOGO_DOTS = 160 // about 2 cm
const logos = new Map<string, Raster>()
/** The logo already in dots. Without it, the receipt is printed all the same. */
async function logo(id: string): Promise<Raster | null> {
  const known = logos.get(id)
  if (known) return known
  try {
    const raster = await Printer.rasterImage(imageUrl(id), { width: LOGO_DOTS, maxHeight: LOGO_DOTS })
    logos.set(id, raster)
    return raster
  } catch {
    return null
  }
}

/**
 * Prints `copies` of the paper on the roll width of the settings, in one job. `drawer` opens the cash drawer after it;
 * with no copies, it is all that is sent.
 */
export async function printPaper(paper: Paper, logoId: string | null, { copies = 1, drawer = false } = {}): Promise<void> {
  const printer = state.printer
  if (!printer) throw new Error('Aucune imprimante choisie.')
  const receipt = copies > 0 ? receiptBytes(paper, { width: state.settings.paper, logo: logoId ? await logo(logoId) : null }) : new Uint8Array()
  try {
    await Printer.print(printer.address, printJob(receipt, copies, drawer ? drawerBytes(printer.address) : null))
  } catch (error) {
    throw failed(error)
  }
}

/** Said when the drawer stays shut: the cash is written all the same, and doing it again would count it twice. */
export const DRAWER_SHUT =
  'L’opération est bien enregistrée : ne la refaites pas. L’imprimante ne répond pas. Vérifiez qu’elle est allumée et proche, ou ouvrez le tiroir avec sa clé.'

/**
 * At one of the moments of screen 27, when its box is ticked: the drawer's command alone, nothing printed, once.
 * Never throws, and is not awaited by the cash screens: the money is already written, a shut drawer must not hold it.
 */
export async function openDrawer(moment: DrawerMoment): Promise<void> {
  const printer = state.printer
  if (!printer || !state.settings.drawer[moment]) return
  try {
    await Printer.print(printer.address, drawerBytes(printer.address))
  } catch {
    Alert.alert('Le tiroir est resté fermé', DRAWER_SHUT)
  }
}
