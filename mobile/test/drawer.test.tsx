import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { type ReactElement, type ReactNode, useEffect } from 'react'
import ClosedDrawer from '../src/app/vendeur/caisse-fermee'
import CountDrawer from '../src/app/vendeur/fermer'
import MoveCash from '../src/app/vendeur/mouvement'
import OpenDrawer from '../src/app/vendeur/ouvrir'
import { SessionProvider, useSession } from '../src/lib/session'
import { type Call, fakeApi, keystore, params, replace } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token', deviceName: 'caisse du comptoir' }
const OPEN = { id: 5, openedAt: '2026-12-21T13:02:00Z', floatCents: 100_000, saleCount: 23 }
const CLOSED = {
  ...OPEN,
  closedAt: '2026-12-21T23:00:00Z',
  expectedCents: 970_000,
  countedCents: 965_000,
  gapCents: -5_000,
  cash: { salesCents: 845_000, refundsCents: 0, cancelledCents: 0, cardsCents: 0, paidInCents: 50_000, paidOutCents: 25_000 },
}

function Signed({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  return shift ? children : null
}
const show = (screenToShow: ReactElement) =>
  render(screenToShow, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <Signed>{children}</Signed>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }))
const posted = (calls: Call[], path: string) =>
  calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => c.body as Record<string, unknown>)

beforeEach(() => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  replace.mockClear()
  params.current = {}
})

test('the float is typed in whole gourdes; sent again after a cut network, it keeps its id', async () => {
  let cut = true
  const calls = fakeApi({
    'POST /shifts': () => {
      if (cut) {
        cut = false
        throw new Error('network')
      }
      return { status: 201, body: OPEN }
    },
  })
  await show(<OpenDrawer />)
  expect(await screen.findByText('Nadia, caisse du comptoir')).toBeOnTheScreen()
  await press(/^2\s000,00/)
  for (const k of ['Effacer', 'Effacer', 'Effacer', 'Effacer', '1', '5', 'Effacer', '0', '00']) await press(k)
  expect(screen.getByLabelText(/Fond de caisse : 1\s000,00\sHTG/)).toBeOnTheScreen()

  await press('Ouvrir la caisse')
  expect(await screen.findByText(/Pas de connexion/)).toBeOnTheScreen()
  await press('Ouvrir la caisse')
  await act(async () => {})
  const [first, second] = posted(calls, '/shifts')
  expect(first).toEqual({ clientId: expect.stringMatching(/^[0-9a-f-]{36}$/), floatCents: 100_000 })
  expect(second!.clientId).toBe(first!.clientId)
  expect(replace).toHaveBeenCalledWith('/vendeur')
})

const drawerApi = (rights: string[], move: (call: Call) => { status?: number; body?: unknown } = () => ({ status: 201, body: OPEN })) =>
  fakeApi({
    'GET /shifts/current': { body: { required: true, shift: OPEN } },
    'GET /me': { body: { rights } },
    'POST /shifts/5/movements': move,
  })

test('a seller with the right moves cash out with a reason of their own, and no PIN is asked', async () => {
  const calls = drawerApi(['cash'])
  await show(<MoveCash />)
  await fireEvent.changeText(await screen.findByLabelText('Montant'), '250')
  expect(screen.getByLabelText(/Sort du tiroir : 250,00\sHTG/)).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Enregistrer la sortie' })).toBeDisabled() // no reason yet
  await press('Autre')
  await fireEvent.changeText(screen.getByLabelText('Le motif'), ' Savon ')
  await act(async () => {})
  expect(screen.queryByText(/Un responsable doit autoriser/)).toBeNull()
  await press('Enregistrer la sortie')
  await act(async () => {})
  expect(posted(calls, '/shifts/5/movements')).toEqual([{ clientId: expect.any(String), amountCents: -25_000, reason: 'Savon' }])
})

test("without the right, the manager's PIN goes with the movement; a wrong one is said and asked again", async () => {
  const calls = drawerApi([], ({ body }) =>
    (body as { approverPin: string }).approverPin === '1234'
      ? { status: 201, body: OPEN }
      : { status: 422, body: { error: { code: 'invalid_pin', message: 'PIN incorrect' } } },
  )
  await show(<MoveCash />)
  await press('Entrée')
  await fireEvent.changeText(await screen.findByLabelText('Montant'), '500')
  await press('Monnaie apportée')
  expect(await screen.findByText(/Nadia n'a pas le droit d'ajouter de l'argent/)).toBeOnTheScreen()
  await press("Enregistrer l'entrée")

  expect(await screen.findByText('Le responsable tape son PIN.')).toBeOnTheScreen()
  for (const d of '9999') await press(d)
  expect(await screen.findByText('PIN incorrect')).toBeOnTheScreen()
  for (const d of '1234') await press(d)
  await act(async () => {})
  const [wrong, right] = posted(calls, '/shifts/5/movements')
  expect(right).toEqual({ clientId: wrong!.clientId, amountCents: 50_000, reason: 'Monnaie apportée', approverPin: '1234' })
})

test('the count is blind: what the drawer expects is not on screen before the count is sent', async () => {
  // A manager's answer carries it: the screen still does not show it. The first answer is lost on the way back.
  let lost = true
  let open = true
  const calls = fakeApi({
    'GET /shifts/current': () => ({ body: { required: false, shift: open ? { ...OPEN, expectedCents: 970_000 } : null } }),
    'POST /shifts/5/close': () => {
      open = false
      if (lost) {
        lost = false
        throw new Error('network')
      }
      return { body: CLOSED }
    },
  })
  await show(<CountDrawer />)
  expect(await screen.findByText(/Depuis \d+ h 02, 23 ventes/)).toBeOnTheScreen()
  expect(screen.queryByText(/9\s700/)).toBeNull()
  for (const k of ['9', '6', '5', '0']) await press(k)
  expect(screen.queryByText(/9\s700/)).toBeNull()
  await press('Fermer et comparer')
  // Closed on the server, the drawer is gone from /shifts/current: the screen stays, and the same count goes again.
  expect(await screen.findByText(/Pas de connexion/)).toBeOnTheScreen()
  expect(replace).not.toHaveBeenCalled()
  await press('Fermer et comparer')
  await act(async () => {})
  expect(posted(calls, '/shifts/5/close')).toEqual([{ countedCents: 965_000 }, { countedCents: 965_000 }])
  expect(replace).toHaveBeenCalledWith('/vendeur/caisse-fermee?id=5')
})

test('the closed drawer shows each line and the gap; a right count gets the check, and Terminé goes back to selling', async () => {
  params.current = { id: '5' }
  fakeApi({ 'GET /shifts/5': { body: CLOSED } })
  const shown = await show(<ClosedDrawer />)
  expect(await screen.findByText(/Il manque 50,00\sHTG/)).toBeOnTheScreen()
  const lines = [
    'Fond de caisse',
    '1\u00a0000,00',
    'Ventes en espèces',
    '8\u00a0450,00',
    'Entrées',
    '+500,00',
    'Sorties',
    '−250,00',
    'Attendu',
    '9\u00a0700,00',
    'Compté par Nadia',
    '9\u00a0650,00',
    'Écart',
    '−50,00',
  ]
  for (const text of lines) expect(screen.getByText(text)).toBeOnTheScreen()
  expect(screen.getByText('!')).toBeOnTheScreen()
  await press('Terminé')
  expect(replace).toHaveBeenCalledWith('/vendeur')
  shown.unmount()

  params.current = { id: '6' }
  const cash = { ...CLOSED.cash, salesCents: 870_000, paidInCents: 0, paidOutCents: 0 }
  fakeApi({ 'GET /shifts/6': { body: { ...CLOSED, id: 6, cash, countedCents: 970_000, gapCents: 0 } } })
  await show(<ClosedDrawer />)
  expect(await screen.findByText('Caisse juste')).toBeOnTheScreen()
  expect(screen.queryByText('!')).toBeNull()
  expect(screen.getAllByText('0,00')).toHaveLength(3) // in, out and the gap: no "−0,00"
})
