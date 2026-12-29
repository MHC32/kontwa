import * as SecureStore from 'expo-secure-store'

/** Which side this phone was set up for, the first time it opened. */
export type Side = 'seller' | 'customer'

/** The shop this phone sells for, chosen once by a manager, and the device token that proves it. */
export type Till = {
  storeId: number
  name: string
  address: string | null
  logoId: string | null
  device: string
  /** What the manager called this till ("caisse du comptoir"). Missing on a phone installed before it was kept. */
  deviceName?: string
}

const SIDE = 'kontwa.side'
const TILL = 'kontwa.till'

/**
 * Kept in the Android keystore, not in plain storage: the device token opens a till to anyone who has it.
 * What cannot be read (an older format, a damaged entry) counts as never saved, and the phone asks again.
 */
async function read<T>(key: string, valid: (value: unknown) => value is T): Promise<T | null> {
  try {
    const value: unknown = JSON.parse((await SecureStore.getItemAsync(key)) ?? 'null')
    return valid(value) ? value : null
  } catch {
    return null
  }
}
const write = (key: string, value: unknown) =>
  value === null ? SecureStore.deleteItemAsync(key) : SecureStore.setItemAsync(key, JSON.stringify(value))

const isSide = (value: unknown): value is Side => value === 'seller' || value === 'customer'
const isTill = (value: unknown): value is Till => {
  const till = value as Partial<Till> | null
  return typeof till?.storeId === 'number' && typeof till.name === 'string' && typeof till.device === 'string' && till.device.length > 0
}

export const readSide = () => read(SIDE, isSide)
export const saveSide = (side: Side | null) => write(SIDE, side)
export const readTill = () => read(TILL, isTill)
export const saveTill = (till: Till | null) => write(TILL, till)

/** The receipt printer, paired in Android and chosen in the app. */
export type SavedPrinter = { address: string; name: string }
const PRINTER = 'kontwa.printer'
const isPrinter = (value: unknown): value is SavedPrinter => {
  const printer = value as Partial<SavedPrinter> | null
  return typeof printer?.address === 'string' && typeof printer.name === 'string'
}
export const readPrinter = () => read(PRINTER, isPrinter)
export const savePrinter = (printer: SavedPrinter | null) => write(PRINTER, printer)

/** The moments the cash drawer opens by itself, each with its own box on screen 27. */
export type DrawerMoments = { sale: boolean; refund: boolean; shift: boolean; move: boolean }
export type DrawerMoment = keyof DrawerMoments
/** How this phone prints: the roll's width, a receipt by itself after each sale, how many, and when the drawer opens. */
export type PrinterSettings = { paper: '58mm' | '80mm'; auto: boolean; copies: number; drawer: DrawerMoments }
export const PRINTER_DEFAULTS: PrinterSettings = {
  paper: '58mm',
  auto: true,
  copies: 1,
  drawer: { sale: false, refund: false, shift: false, move: false },
}
export const MAX_COPIES = 3
const SETTINGS = 'kontwa.printer.settings'
const isMoments = (value: unknown): value is DrawerMoments => {
  const d = value as Partial<DrawerMoments> | null
  return [d?.sale, d?.refund, d?.shift, d?.move].every((on) => typeof on === 'boolean')
}
/** `drawer` was one switch before screen 27, for cash sales only: a phone set up then keeps it. */
type Kept = Omit<PrinterSettings, 'drawer'> & { drawer: DrawerMoments | boolean }
const isSettings = (value: unknown): value is Kept => {
  const s = value as Partial<Kept> | null
  return (
    (s?.paper === '58mm' || s?.paper === '80mm') &&
    typeof s.auto === 'boolean' &&
    Number.isInteger(s.copies) &&
    (s.copies as number) >= 1 &&
    (s.copies as number) <= MAX_COPIES &&
    (typeof s.drawer === 'boolean' || isMoments(s.drawer))
  )
}
/** Never set, or unreadable: the defaults, as on a new phone. */
export async function readPrinterSettings(): Promise<PrinterSettings> {
  const kept = await read(SETTINGS, isSettings)
  if (!kept) return PRINTER_DEFAULTS
  const { drawer } = kept
  return { ...kept, drawer: typeof drawer === 'boolean' ? { ...PRINTER_DEFAULTS.drawer, sale: drawer } : drawer }
}
export const savePrinterSettings = (settings: PrinterSettings) => write(SETTINGS, settings)

/** What the shop's code gave this phone: who it is, and what it signs its payments with. `lag`: how far its clock is from the server's. */
export type SavedPhone = { phoneId: number; token: string; secret: string; lag: number }
const PHONE = 'kontwa.customer'
const isPhone = (value: unknown): value is SavedPhone => {
  const phone = value as Partial<SavedPhone> | null
  return typeof phone?.phoneId === 'number' && !!phone.token && !!phone.secret && typeof phone.lag === 'number'
}
export const readPhone = () => read(PHONE, isPhone)
export const savePhone = (phone: SavedPhone | null) => write(PHONE, phone)
