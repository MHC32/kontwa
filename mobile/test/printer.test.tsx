import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { PrinterErrorCode } from 'expo-escpos-printer'
import { type ReactElement, type ReactNode, useEffect } from 'react'
import PrinterScreen from '../src/app/vendeur/imprimante'
import Receipt from '../src/app/vendeur/recu'
import { BasketProvider, useBasket } from '../src/lib/basket'
import type { Sale } from '../src/lib/checkout'
import { changePrinterSettings, choosePrinter, printerError, wakePrinter } from '../src/lib/printer'
import { SessionProvider, useSession } from '../src/lib/session'
import { fakeApi, keystore, printer } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const PT210 = { address: '00:00:00:00:00:01', name: 'PT-210' }
const CASH: Sale = {
  id: 9,
  code: 'A-9',
  createdAt: '2026-12-21T19:32:00Z',
  totalCents: 95_000,
  changeCents: 5_000,
  items: [{ lineId: 1, name: 'Riz 5 lb', quantity: 1, lineTotalCents: 95_000 }],
  payments: [{ name: 'Espèces', amountCents: 95_000, tenderedCents: 100_000 }],
}
const CARD: Sale = { ...CASH, id: 10, changeCents: 0, payments: [{ name: 'Carte Kontwa', amountCents: 95_000, tenderedCents: null }] }
const DRAWER = [0x1b, 0x70, 0x00, 0x19, 0xfa]
const AFTER_CASH = { sale: true, refund: false, shift: false, move: false }

function Sold({ sale, children }: { sale: Sale; children: ReactNode }) {
  const { shift, start } = useSession()
  const { done, finish } = useBasket()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  useEffect(() => {
    if (!done) finish(sale)
  }, [done, finish, sale])
  return shift && done ? children : null
}
const show = (element: ReactElement, sale: Sale = CASH) =>
  render(element, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <BasketProvider>
            <Sold sale={sale}>{children}</Sold>
          </BasketProvider>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })

const sent = (call: number) => Array.from(printer.print.mock.calls[call]![1])
const text = (bytes: number[]) => String.fromCharCode(...bytes)
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

beforeEach(async () => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  fakeApi({ 'GET /settings/receipt': { body: { header: '', footer: 'Mèsi anpil !' } } })
  printer.print.mockClear()
  await wakePrinter()
  await choosePrinter(PT210)
})

test('a sale prints once by itself; a printer that is off is said, and the receipt can be asked again', async () => {
  printer.print.mockRejectedValueOnce(Object.assign(new Error('native'), { code: 'PRINTER_UNREACHABLE' }))
  await show(<Receipt />)
  expect(await screen.findByText(/ne répond pas/)).toBeOnTheScreen()
  expect(printer.print).toHaveBeenCalledTimes(1)

  await fireEvent.press(screen.getByRole('button', { name: 'Réimprimer' }))
  expect(await screen.findByText('Reçu imprimé')).toBeOnTheScreen()
  await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(2))
  expect(printer.print.mock.calls[1]![0]).toBe(PT210.address)
  expect(text(sent(1))).toContain('Riz 5 lb')
})

test('the copies and the drawer of a cash sale go out in one job, the drawer once and last; a reprint is one copy without it', async () => {
  await changePrinterSettings({ copies: 2, drawer: AFTER_CASH })
  await show(<Receipt />)
  expect(await screen.findByText('Reçu imprimé')).toBeOnTheScreen()
  expect(printer.print).toHaveBeenCalledTimes(1)
  const job = text(sent(0))
  expect(count(job, 'Riz 5 lb')).toBe(2)
  expect(count(job, text(DRAWER))).toBe(1)
  expect(job.endsWith(text(DRAWER))).toBe(true)

  await fireEvent.press(screen.getByRole('button', { name: 'Réimprimer' }))
  await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(2))
  expect(count(text(sent(1)), 'Riz 5 lb')).toBe(1)
  expect(text(sent(1))).not.toContain(text(DRAWER))
})

test('a drawer that did not open because the printer was off opens with the receipt asked again', async () => {
  await changePrinterSettings({ drawer: AFTER_CASH })
  printer.print.mockRejectedValueOnce(Object.assign(new Error('native'), { code: 'PRINTER_UNREACHABLE' }))
  await show(<Receipt />)
  expect(await screen.findByText(/ne répond pas/)).toBeOnTheScreen()
  await fireEvent.press(screen.getByRole('button', { name: 'Réimprimer' }))
  expect(await screen.findByText('Reçu imprimé')).toBeOnTheScreen()
  expect(text(sent(1)).endsWith(text(DRAWER))).toBe(true)
})

test('with no receipt after each sale, a cash sale still opens the drawer, and nothing is said about a receipt', async () => {
  await changePrinterSettings({ auto: false, drawer: AFTER_CASH })
  await show(<Receipt />)
  await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1))
  expect(sent(0)).toEqual(DRAWER)
  expect(screen.queryByText('Impression…')).toBeNull()
  expect(screen.queryByText('Reçu imprimé')).toBeNull()
})

test('a card sale never opens the drawer, and nothing at all goes out when both are off', async () => {
  await changePrinterSettings({ drawer: AFTER_CASH })
  const first = await show(<Receipt />, CARD)
  expect(await screen.findByText('Reçu imprimé')).toBeOnTheScreen()
  expect(text(sent(0))).not.toContain(text(DRAWER))
  first.unmount()

  printer.print.mockClear()
  await changePrinterSettings({ auto: false })
  await show(<Receipt />, CARD)
  expect(await screen.findByText('Vente enregistrée')).toBeOnTheScreen()
  expect(printer.print).not.toHaveBeenCalled()
})

test('80 mm paper prints 48 letters a line, on Sunmi’s printer the drawer takes its own command', async () => {
  await choosePrinter({ address: '00:11:22:33:44:55', name: 'InnerPrinter' })
  await changePrinterSettings({ paper: '80mm', drawer: AFTER_CASH })
  await show(<Receipt />)
  await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1))
  expect(text(sent(0))).toContain('-'.repeat(48))
  expect(text(sent(0)).endsWith(text([0x10, 0x14, 0x00, 0x00, 0x00]))).toBe(true)
})

test('every error code has its own words for the seller; a cut line says to look at the paper first', () => {
  const codes: PrinterErrorCode[] = [
    'UNSUPPORTED',
    'BLUETOOTH_UNAVAILABLE',
    'BLUETOOTH_OFF',
    'PERMISSION_DENIED',
    'INVALID_ADDRESS',
    'CONNECT_TIMEOUT',
    'PRINTER_UNREACHABLE',
    'WRITE_FAILED',
    'PARTIAL_WRITE',
    'IMAGE_INVALID',
  ]
  const said = codes.map((code) => printerError({ code }))
  expect(new Set(said).size).toBe(codes.length)
  expect(printerError({ code: 'PARTIAL_WRITE' })).toMatch(/papier avant de réimprimer/)
  expect(printerError({ code: 'BLUETOOTH_OFF' })).toMatch(/Bluetooth est éteint/)
  expect(printerError(new Error('anything'))).toBe('L’impression a échoué. Réessayez.')
})

test('screens 14 and 27: the settings answer at once and are kept on the phone', async () => {
  await show(<PrinterScreen />)
  expect(await screen.findByText('PT-210')).toBeOnTheScreen()
  expect(screen.getByText('Connectée, Bluetooth')).toBeOnTheScreen()
  // The printer in use is not offered again; the other devices are.
  expect(await screen.findByRole('button', { name: 'Utiliser Casque' })).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Utiliser PT-210' })).toBeNull()

  const minus = screen.getByRole('button', { name: 'Moins' })
  const plus = screen.getByRole('button', { name: 'Plus' })
  expect(minus).toBeDisabled()
  await fireEvent.press(screen.getByRole('button', { name: '80 mm' }))
  await fireEvent.press(screen.getByRole('switch', { name: 'Après chaque vente' }))
  await fireEvent.press(plus)
  await fireEvent.press(plus)
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Après une vente en espèces' }))
  await fireEvent.press(screen.getByRole('checkbox', { name: "À chaque entrée ou sortie d'argent" }))

  expect(screen.getByText('3')).toBeOnTheScreen()
  expect(plus).toBeDisabled()
  expect(screen.getByRole('button', { name: '80 mm' })).toBeSelected()
  expect(screen.getByRole('switch', { name: 'Après chaque vente' })).not.toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Après une vente en espèces' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Après un remboursement en espèces' })).not.toBeChecked()
  const drawer = { sale: true, refund: false, shift: false, move: true }
  await waitFor(() => expect(JSON.parse(keystore.get('kontwa.printer.settings')!)).toEqual({ paper: '80mm', auto: false, copies: 3, drawer }))

  // The app opened again: the same settings come back from the phone.
  await wakePrinter()
  expect(screen.getByText('3')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: '80 mm' })).toBeSelected()

  // The test receipt follows the paper chosen.
  await fireEvent.press(screen.getByRole('button', { name: 'Imprimer un essai' }))
  await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1))
  expect(text(sent(0))).toContain('-'.repeat(48))
  expect(text(sent(0))).not.toContain(text(DRAWER))
})

test('screen 14: another paired printer is chosen and kept', async () => {
  await show(<PrinterScreen />)
  await fireEvent.press(await screen.findByRole('button', { name: 'Utiliser Casque' }))
  // PT-210 goes back to the list, Casque into the card.
  expect(await screen.findByRole('button', { name: 'Utiliser PT-210' })).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Utiliser Casque' })).toBeNull()
  expect(screen.getByText('Casque')).toBeOnTheScreen()
  expect(printer.connect).toHaveBeenLastCalledWith('00:00:00:00:00:09')
  expect(JSON.parse(keystore.get('kontwa.printer')!)).toEqual({ address: '00:00:00:00:00:09', name: 'Casque' })
})
