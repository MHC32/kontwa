import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { type ReactElement, type ReactNode, useEffect } from 'react'
import { Alert } from 'react-native'
import CountDrawer from '../src/app/vendeur/fermer'
import MoveCash from '../src/app/vendeur/mouvement'
import OpenDrawer from '../src/app/vendeur/ouvrir'
import { changePrinterSettings, choosePrinter, DRAWER_SHUT, wakePrinter } from '../src/lib/printer'
import { type DrawerMoments, PRINTER_DEFAULTS, readPrinterSettings } from '../src/lib/saved'
import { SessionProvider, useSession } from '../src/lib/session'
import { fakeApi, keystore, printer, replace } from './fakes'

// Screen 27: the drawer opens by itself at the moments ticked, with the printer's own command, once, and nothing printed.

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const OPEN = { id: 5, openedAt: '2026-12-21T13:02:00Z', floatCents: 100_000, saleCount: 23 }
const CLOSED = {
  ...OPEN,
  closedAt: '2026-12-21T23:00:00Z',
  expectedCents: 100_000,
  countedCents: 100_000,
  gapCents: 0,
  cash: { salesCents: 0, refundsCents: 0, cancelledCents: 0, cardsCents: 0, paidInCents: 0, paidOutCents: 0 },
}
const ESC_P = [0x1b, 0x70, 0x00, 0x19, 0xfa]
const SUNMI = [0x10, 0x14, 0x00, 0x00, 0x00]
const NONE: DrawerMoments = { sale: false, refund: false, shift: false, move: false }

function Signed({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  return shift ? children : null
}
const show = (element: ReactElement) =>
  render(element, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <Signed>{children}</Signed>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }))
const kicks = () => printer.print.mock.calls.map(([, bytes]) => Array.from(bytes))
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})

beforeEach(async () => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  replace.mockClear()
  alert.mockClear()
  await wakePrinter()
  await choosePrinter({ address: '00:00:00:00:00:01', name: 'PT-210' })
  printer.print.mockClear()
})

test('an old phone keeps its one switch as the box of cash sales, and the rest of its settings', async () => {
  keystore.set('kontwa.printer.settings', JSON.stringify({ paper: '80mm', auto: false, copies: 2, drawer: true }))
  expect(await readPrinterSettings()).toEqual({ paper: '80mm', auto: false, copies: 2, drawer: { ...NONE, sale: true } })
  keystore.set('kontwa.printer.settings', JSON.stringify({ paper: '58mm', auto: true, copies: 1, drawer: false }))
  expect((await readPrinterSettings()).drawer).toEqual(NONE)
  // A new phone: every box empty.
  keystore.delete('kontwa.printer.settings')
  expect(await readPrinterSettings()).toEqual(PRINTER_DEFAULTS)
  expect(PRINTER_DEFAULTS.drawer).toEqual(NONE)
})

test('opening the till opens the drawer once, even when the first try was lost, and prints nothing', async () => {
  await changePrinterSettings({ drawer: { ...NONE, shift: true } })
  let cut = true
  fakeApi({
    'POST /shifts': () => {
      if (cut) {
        cut = false
        throw new Error('network')
      }
      return { status: 201, body: OPEN }
    },
  })
  await show(<OpenDrawer />)
  await press('Ouvrir la caisse')
  expect(await screen.findByText(/Pas de connexion/)).toBeOnTheScreen()
  expect(printer.print).not.toHaveBeenCalled()
  await press('Ouvrir la caisse')
  await act(async () => {})
  expect(kicks()).toEqual([ESC_P])
  expect(replace).toHaveBeenCalledWith('/vendeur')
})

test('a till opened meanwhile from another screen does not open the drawer', async () => {
  await changePrinterSettings({ drawer: { ...NONE, shift: true } })
  fakeApi({ 'POST /shifts': { status: 409, body: { error: { code: 'shift_already_open', message: 'Déjà ouverte' } } } })
  await show(<OpenDrawer />)
  await press('Ouvrir la caisse')
  await act(async () => {})
  expect(replace).toHaveBeenCalledWith('/vendeur')
  expect(printer.print).not.toHaveBeenCalled()
})

test('closing the till opens the drawer once the count is written, with Sunmi’s own command', async () => {
  await choosePrinter({ address: '00:11:22:33:44:55', name: 'InnerPrinter' })
  await changePrinterSettings({ drawer: { ...NONE, shift: true } })
  printer.print.mockClear()
  fakeApi({ 'GET /shifts/current': { body: { required: true, shift: OPEN } }, 'POST /shifts/5/close': { body: CLOSED } })
  await show(<CountDrawer />)
  await press('1')
  expect(printer.print).not.toHaveBeenCalled() // not on entering the count: that would be an opening by hand
  await press('Fermer et comparer')
  await act(async () => {})
  expect(kicks()).toEqual([SUNMI])
  expect(replace).toHaveBeenCalledWith('/vendeur/caisse-fermee?id=5')
})

const moveApi = () =>
  fakeApi({
    'GET /shifts/current': { body: { required: true, shift: OPEN } },
    'GET /me': { body: { rights: ['cash'] } },
    'POST /shifts/5/movements': { status: 201, body: OPEN },
  })
const moveOut = async () => {
  const shown = await show(<MoveCash />)
  await fireEvent.changeText(await screen.findByLabelText('Montant'), '250')
  await press('Glace')
  await press('Enregistrer la sortie')
  await act(async () => {})
  return shown
}

test('cash in or out opens the drawer only when its own box is ticked', async () => {
  moveApi()
  await changePrinterSettings({ drawer: { ...NONE, sale: true, shift: true } })
  ;(await moveOut()).unmount()
  expect(printer.print).not.toHaveBeenCalled()

  await changePrinterSettings({ drawer: { ...NONE, move: true } })
  await moveOut()
  expect(kicks()).toEqual([ESC_P])
})

test('a printer that does not answer is said, and the cash already written is not held back', async () => {
  moveApi()
  await changePrinterSettings({ drawer: { ...NONE, move: true } })
  printer.print.mockRejectedValueOnce(Object.assign(new Error('native'), { code: 'PRINTER_UNREACHABLE' }))
  await moveOut()
  expect(printer.print).toHaveBeenCalledTimes(1)
  expect(alert).toHaveBeenCalledWith('Le tiroir est resté fermé', DRAWER_SHUT)
  expect(DRAWER_SHUT).toMatch(/ne la refaites pas/)
})

test('with no printer chosen, a ticked box changes nothing and says nothing', async () => {
  await choosePrinter(null)
  moveApi()
  await changePrinterSettings({ drawer: { ...NONE, move: true } })
  await moveOut()
  expect(printer.print).not.toHaveBeenCalled()
  expect(alert).not.toHaveBeenCalled()
})
