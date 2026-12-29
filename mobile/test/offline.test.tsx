import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import { Alert, AppState, type AppStateStatus, View } from 'react-native'
import type { Line, Product } from '../../shared/basket'
import { formatHtg } from '../../shared/money'
import Sell from '../src/app/vendeur'
import SellerLayout from '../src/app/vendeur/_layout'
import Checkout from '../src/app/vendeur/encaisser'
import CountDrawer from '../src/app/vendeur/fermer'
import WaitingSales from '../src/app/vendeur/ventes'
import { BasketProvider } from '../src/lib/basket'
import type { SaleBody } from '../src/lib/checkout'
import { keepSale, NEEDS_NETWORK, needsNetwork, remembered, useAutoSend } from '../src/lib/offline'
import { readHolder } from '../src/lib/pay'
import { SessionProvider, useSession } from '../src/lib/session'
import { SHELF } from '../src/lib/shelf'
import { type Call, fakeApi, keystore, params, push, replace, sqlite } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const RICE: Product = {
  id: 1,
  name: 'Riz 5 lb',
  categoryId: 1,
  barcode: '0001',
  soldBy: 'unit',
  priceCents: 30_000,
  stock: 10,
  trackStock: true,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  color: null,
  description: null,
  modifierIds: [],
  taxes: [{ id: 1, name: 'TCA', rate: 1000, included: false }],
}
const OIL: Product = { ...RICE, id: 2, name: 'Huile', barcode: '0002', priceCents: 50_000, taxes: [] }
const CASH = { id: 1, name: 'Espèces', kind: 'cash' as const, roundingStepCents: 500, roundingRule: 'nearest' as const, asksPhone: false }
const SELLER = { id: 7, fullName: 'Nadia Pierre', role: 'seller' as const }
const TICKET = { id: 9, code: 'A-9', createdAt: '2026-12-21T14:32:00Z', totalCents: 33_000, changeCents: 0, items: [], payments: [] }

/** No answer at all: what fetch does when the phone has no network. */
const CUT = () => {
  throw new TypeError('Network request failed')
}
const tickets = (calls: Call[]) => calls.filter((c) => c.path === '/tickets').map((c) => c.body as SaleBody & { offline?: { employeeId: number } })
const waiting = () =>
  sqlite.all('SELECT client_id AS clientId, refused FROM waiting ORDER BY seq') as Array<{ clientId: string; refused: string | null }>

/** Sales made earlier without network, as the shelf and checkout write them. */
const kept = (...products: Product[]) =>
  products.map((p, i) => {
    const lines: Line[] = [{ item: p, quantity: 1, unitPriceCents: p.priceCents!, options: [] }]
    const body = {
      clientId: `00000000-0000-4000-8000-00000000000${i}`,
      items: [{ productId: p.id, quantity: 1 }],
      payments: [{ methodId: 1, tenderedCents: 100_000 }],
    }
    keepSale(body, lines, [CASH], { id: SELLER.id, storeId: TILL.storeId })
    return body.clientId
  })

/** The seller's screens, with what the layout runs behind them. */
function Signed({ children, token = 'shift-token' }: { children: ReactNode; token?: string }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token, seller: SELLER }), [start, token])
  return shift ? children : null
}
function Sender() {
  useAutoSend()
  return null
}
const wrap =
  (token?: string) =>
  ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
      <SessionProvider>
        <Signed token={token}>
          <BasketProvider>
            <Sender />
            {children}
          </BasketProvider>
        </Signed>
      </SessionProvider>
    </QueryClientProvider>
  )

let front: ((state: AppStateStatus) => void) | null = null
const alert = jest.spyOn(Alert, 'alert')
beforeEach(() => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  sqlite.clear()
  sqlite.broken = false
  push.mockClear()
  replace.mockClear()
  alert.mockReset()
  params.current = {}
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    front = listener
    return { remove: () => {} }
  })
})
/** The seller comes back to the app: it tries to send. */
const backToFront = () => act(async () => front?.('active'))

/** No network at all while `cut()`: not even the paths the test does not answer. */
const nothingAnswers = (cut: () => boolean) => {
  const answer = globalThis.fetch
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    cut() ? Promise.reject(new TypeError('Network request failed')) : answer(...args)) as typeof fetch
}

const shop = (cut: () => boolean, tickets: (call: Call) => { status?: number; body?: unknown } = () => ({ status: 201, body: TICKET })) => {
  const online =
    <T,>(answer: T) =>
    () =>
      cut() ? CUT() : answer
  return fakeApi({
    'GET /categories': online({ body: { categories: [] } }),
    'GET /products?limit=100&search=': online({ body: { products: [RICE, OIL] } }),
    [`GET ${SHELF}`]: online({ body: { products: [RICE, OIL] } }),
    'GET /payment-methods': online({ body: { paymentMethods: [CASH] } }),
    'POST /tickets': (call) => (cut() ? CUT() : tickets(call)),
  })
}

test('a cash sale without network is kept with its id, its receipt is ready, and it leaves once, alone, when the network is back', async () => {
  let cut = false
  let recorded = 0
  const calls = shop(
    () => cut,
    () => {
      recorded++
      return { status: 201, body: TICKET }
    },
  )
  await render(
    <>
      <Sell />
      <Checkout />
    </>,
    { wrapper: wrap() },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await screen.findByLabelText(`À payer : ${formatHtg(33_000)}`)

  cut = true
  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
  const [first] = tickets(calls)
  expect(waiting()).toEqual([{ clientId: first!.clientId, refused: null }])

  // Still no network: the app tries again, the sale stays.
  await backToFront()
  expect(waiting()).toHaveLength(1)

  cut = false
  await waitFor(async () => {
    await backToFront()
    expect(waiting()).toEqual([])
  })
  expect(recorded).toBe(1)
  const sent = tickets(calls)
  expect(new Set(sent.map((s) => s.clientId))).toEqual(new Set([first!.clientId]))
  // The very sale: the price shown, the seller who made it, the total the customer saw.
  expect(sent.at(-1)).toMatchObject({
    items: [{ productId: 1, quantity: 1, unitPriceCents: 30_000 }],
    payments: [{ methodId: 1, tenderedCents: 33_000 }],
    offline: { employeeId: 7, totalCents: 33_000 },
  })
})

test('an answer lost on the way: the resend finds the ticket already there, and nothing is sold twice', async () => {
  const recorded = new Map<string, unknown>()
  let lose = true
  const calls = shop(
    () => false,
    (call) => {
      const { clientId } = call.body as SaleBody
      const known = recorded.has(clientId)
      recorded.set(clientId, call.body)
      if (lose) {
        lose = false
        return CUT() // written by the API, the answer never came back
      }
      return { status: known ? 200 : 201, body: TICKET }
    },
  )
  await render(
    <>
      <Sell />
      <Checkout />
    </>,
    { wrapper: wrap() },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
  // Kept, then sent again at once by the app: the API answers with the ticket it already has.
  await waitFor(() => expect(waiting()).toEqual([]))
  const sent = tickets(calls)
  expect(sent).toHaveLength(2)
  expect(sent[1]!.clientId).toBe(sent[0]!.clientId)
  expect(recorded.size).toBe(1)
})

test('when the app opens, the oldest leaves first; a cut stops the rest, in order, for the next try', async () => {
  const ids = kept(RICE, OIL, RICE)
  let answered = 0
  const calls = shop(
    () => false,
    () => (++answered === 2 ? CUT() : { status: 201, body: TICKET }),
  )
  // Another seller opens the till: the sales leave under their session, each still the work of whoever made it.
  await render(<View />, { wrapper: wrap('next-token') })
  await waitFor(() => expect(waiting().map((w) => w.clientId)).toEqual([ids[1], ids[2]]))
  await backToFront()
  await waitFor(() => expect(waiting()).toEqual([]))
  const sent = calls.filter((c) => c.path === '/tickets')
  expect(sent.map((c) => (c.body as SaleBody).clientId)).toEqual([ids[0], ids[1], ids[1], ids[2]])
  expect(sent.every((c) => c.token === 'next-token' && (c.body as { offline: { employeeId: number } }).offline.employeeId === 7)).toBe(true)
})

test('a sale the API refuses is set aside with its reason, does not hold the ones after it, and is removed only once confirmed', async () => {
  const ids = kept(RICE, OIL)
  shop(
    () => false,
    (call) =>
      (call.body as SaleBody).clientId === ids[0]
        ? { status: 409, body: { error: { code: 'offline_total_changed', message: 'Une remise a changé depuis cette vente' } } }
        : { status: 201, body: TICKET },
  )
  await render(<Sell />, { wrapper: wrap() })
  await waitFor(() => expect(waiting()).toEqual([{ clientId: ids[0], refused: 'Une remise a changé depuis cette vente' }]))
  // No alert in the middle of a sale: the band says it, and leads to the list (screen 16).
  expect(alert).not.toHaveBeenCalled()
  await fireEvent.press(await screen.findByRole('button', { name: 'Vente refusée, 1 vente à vérifier' }))
  expect(push).toHaveBeenCalledWith('/vendeur/ventes')

  await screen.unmount()
  await render(<WaitingSales />, { wrapper: wrap() })
  expect(await screen.findByText('1 vente refusée par le serveur')).toBeOnTheScreen()
  // Its cause settled in the back-office, it can be sent again from here.
  expect(screen.getByRole('button', { name: 'Réessayer maintenant' })).toBeEnabled()
  await fireEvent.press(await screen.findByRole('button', { name: /^Vente HC0000000000, 330,00\sHTG, refusée : Une remise a changé/ }))
  const [title, text, buttons] = alert.mock.calls.at(-1)!
  expect(title).toBe('Retirer la vente HC0000000000 ?')
  expect(text).toMatch(/Une remise a changé depuis cette vente\. Retirée, elle ne sera jamais enregistrée/)
  // “Annuler” keeps it; only “Retirer” takes it off the phone.
  await act(async () => buttons!.find((b) => b.text === 'Annuler')!.onPress?.())
  expect(waiting()).toHaveLength(1)
  await act(async () => buttons!.find((b) => b.text === 'Retirer')!.onPress!())
  expect(waiting()).toEqual([])
  expect(await screen.findByText('Plus rien n’attend sur ce téléphone.')).toBeOnTheScreen()
})

test('an expired session stops the sending and asks for a PIN: the sales wait for the next one', async () => {
  kept(RICE)
  shop(
    () => false,
    () => ({ status: 401, body: { error: { code: 'session_expired', message: 'Session expirée' } } }),
  )
  await render(<View />, { wrapper: wrap() })
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/vendeur/pin'))
  expect(waiting()).toEqual([{ clientId: expect.any(String), refused: null }])
})

test('without any network, the shelf, its search and cash come from the copies on the phone', async () => {
  await remembered(1, SHELF, async () => ({ products: [RICE, OIL] }))
  await remembered(1, '/payment-methods', async () => ({ paymentMethods: [CASH] }))
  await remembered(1, '/categories', async () => ({ categories: [] }))
  // Every path, asked or not: no answer.
  const calls: Call[] = []
  globalThis.fetch = jest.fn(async (url: string) => {
    calls.push({ path: url.replace(/^https?:\/\/[^/]+/, ''), method: '', body: undefined, token: null })
    return CUT()
  }) as unknown as typeof fetch
  await render(
    <>
      <Sell />
      <Checkout />
    </>,
    { wrapper: wrap() },
  )
  expect(await screen.findByRole('button', { name: /^Huile/ })).toBeOnTheScreen()
  await fireEvent.changeText(screen.getByLabelText('Article ou code-barres'), 'riz')
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Huile/ })).toBeNull())
  await fireEvent.press(screen.getByRole('button', { name: /^Riz 5 lb/ }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
  expect(waiting()).toHaveLength(1)
  expect(calls.some((c) => c.path.startsWith('/products?limit=100&search=riz'))).toBe(true)
})

test('without network, the favorites come from the copy on the phone; a search there still looks through the whole shop', async () => {
  await remembered(1, SHELF, async () => ({ products: [RICE, { ...OIL, favorite: true }] }))
  await remembered(1, '/categories', async () => ({ categories: [] }))
  globalThis.fetch = jest.fn(CUT) as unknown as typeof fetch
  await render(<Sell />, { wrapper: wrap() })
  expect(await screen.findByRole('button', { name: /^Huile/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Favoris' })).toBeSelected()
  expect(screen.queryByRole('button', { name: /^Riz 5 lb/ })).toBeNull()
  await fireEvent.changeText(screen.getByLabelText('Article ou code-barres'), 'riz')
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Huile/ })).toBeNull())
  expect(screen.getByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
})

test('a copy kept before the favorites existed has none: no tab, no error, the whole shelf', async () => {
  await remembered(1, SHELF, async () => ({ products: [RICE, OIL] })) // no `favorite` field at all
  await remembered(1, '/categories', async () => ({ categories: [] }))
  globalThis.fetch = jest.fn(CUT) as unknown as typeof fetch
  await render(<Sell />, { wrapper: wrap() })
  expect(await screen.findByRole('button', { name: /^Huile/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Tout' })).toBeSelected()
  expect(screen.queryByRole('button', { name: 'Favoris' })).toBeNull()
})

test('a phone that refuses to write keeps nothing it cannot: the sale is refused, the basket stays', async () => {
  sqlite.broken = true
  shop(() => false)
  await render(
    <>
      <Sell />
      <Checkout />
    </>,
    { wrapper: wrap() },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  shop(() => true)
  await fireEvent.press(await screen.findByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Vente non enregistrée', 'Ce téléphone refuse de garder la vente : attendez le réseau.'))
  expect(push).not.toHaveBeenCalledWith('/vendeur/recu')
  expect(screen.getByRole('button', { name: /Panier : 1 article/ })).toBeOnTheScreen()
})

test('without network, what needs the server is refused in words: a card, a phone, points', async () => {
  fakeApi({ 'POST /store-cards/lookup': CUT, 'POST /phone-taps': CUT })
  await expect(readHolder('04a1b2c3d4e5f6', 'shift-token')).rejects.toThrow(NEEDS_NETWORK)
  await expect(readHolder(`KW1.42.1.${'a'.repeat(22)}`, 'shift-token')).rejects.toThrow(NEEDS_NETWORK)
  const sale = { clientId: 'x', items: [{ productId: 1, quantity: 1 }] }
  expect(
    needsNetwork({
      ...sale,
      payments: [
        { methodId: 3, points: 50 },
        { methodId: 1, tenderedCents: 1_000 },
      ],
    }),
  ).toBe(NEEDS_NETWORK)
  expect(needsNetwork({ ...sale, payments: [{ methodId: 2, amountCents: 1_000, cardToken: '04a1' }] })).toBe(NEEDS_NETWORK)
  expect(needsNetwork({ ...sale, payments: [{ methodId: 1, tenderedCents: 1_000 }] })).toBeNull()
})

test('without network the shelf says so calmly: the band, the sales to send, and the basket’s label', async () => {
  kept(RICE, OIL)
  await remembered(1, SHELF, async () => ({ products: [RICE, OIL] }))
  shop(() => true)
  nothingAnswers(() => true)
  await render(<Sell />, { wrapper: wrap() })
  expect(await screen.findByRole('button', { name: 'Hors ligne, 2 ventes à envoyer' })).toBeOnTheScreen()
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  expect(screen.getByText('2 ventes attendent le réseau')).toBeOnTheScreen()
})

test('the band goes once the network is back and every sale has left', async () => {
  kept(RICE)
  let cut = true
  shop(() => cut)
  nothingAnswers(() => cut)
  await render(<Sell />, { wrapper: wrap() })
  expect(await screen.findByRole('button', { name: 'Hors ligne, 1 vente à envoyer' })).toBeOnTheScreen()
  cut = false
  await backToFront()
  await waitFor(() => expect(screen.queryByRole('button', { name: /à envoyer/ })).toBeNull())
  expect(screen.queryByText(/Hors ligne/)).toBeNull()
  expect(waiting()).toEqual([])
})

test('nobody leaves the till while a sale waits: screen 16 holds them, “Réessayer maintenant” lets them go once it has left', async () => {
  kept(RICE)
  let cut = true
  shop(() => cut)
  await render(<Sell />, { wrapper: wrap() })
  await fireEvent.press(await screen.findByRole('button', { name: 'Ma caisse, changer de vendeur' }))
  const call = alert.mock.calls.findLast((c) => c[0] === TILL.name)!
  await act(async () => call[2]!.find((b) => b.text === 'Changer de vendeur')!.onPress!())
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/ventes?pour=vendeur'))
  expect(replace).not.toHaveBeenCalledWith('/vendeur/pin')

  await screen.unmount()
  params.current = { pour: 'vendeur' }
  await render(<WaitingSales />, { wrapper: wrap() })
  expect(await screen.findByText('1 vente n’est pas encore envoyée')).toBeOnTheScreen()
  expect(screen.getByLabelText(/^Vente HC0000000000, 330,00\sHTG, à envoyer$/)).toBeOnTheScreen()
  const go = screen.getByRole('button', { name: 'Changer de vendeur' })
  expect(go).toBeDisabled()
  await fireEvent.press(go)
  expect(replace).not.toHaveBeenCalledWith('/vendeur/pin')

  await fireEvent.press(screen.getByRole('button', { name: 'Réessayer maintenant' }))
  expect(waiting()).toHaveLength(1) // still no network
  cut = false
  await fireEvent.press(screen.getByRole('button', { name: 'Réessayer maintenant' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Changer de vendeur' })).toBeEnabled())
  expect(waiting()).toEqual([])
  await fireEvent.press(screen.getByRole('button', { name: 'Changer de vendeur' }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/vendeur/pin'))
})

test('the customer’s side is held the same way, and turns the phone once the sales have left', async () => {
  kept(RICE)
  shop(() => false)
  params.current = { pour: 'client' }
  await render(<WaitingSales />, { wrapper: wrap() })
  const go = await screen.findByRole('button', { name: 'Passer côté client' })
  await waitFor(() => expect(go).toBeEnabled())
  await fireEvent.press(go)
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
  expect(keystore.get('kontwa.side')).toBe('"customer"')
})

test('the same sale kept twice (a double tap) is one sale on the phone', () => {
  const [id] = kept(RICE)
  kept(RICE)
  expect(waiting()).toEqual([{ clientId: id, refused: null }])
})

test('a “yes” that cannot be read is no answer: the sale stays on the phone', async () => {
  kept(RICE)
  const fetched = jest.fn(async () => new Response('<html>Wi-Fi gratuit</html>', { status: 200 }))
  globalThis.fetch = fetched as unknown as typeof fetch
  await render(<View />, { wrapper: wrap() })
  await waitFor(() => expect(fetched).toHaveBeenCalled())
  expect(waiting()).toEqual([{ clientId: expect.any(String), refused: null }])
})

test('as soon as a seller signs in, the layout copies the shelf, the ways to pay and the receipt’s words', async () => {
  fakeApi({
    [`GET ${SHELF}`]: { body: { products: [RICE] } },
    'GET /payment-methods': { body: { paymentMethods: [CASH] } },
    'GET /settings/receipt': { body: { header: '', footer: 'Mèsi !' } },
  })
  await render(<SellerLayout />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <Signed>{children}</Signed>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })
  await waitFor(() =>
    expect(sqlite.all('SELECT path FROM copies WHERE store_id = 1 ORDER BY path')).toEqual([
      { path: '/payment-methods' },
      { path: SHELF },
      { path: '/settings/receipt' },
    ]),
  )
})

test('the drawer closes only once the sales made without network have left: they count in it', async () => {
  kept(RICE)
  let cut = true
  const calls = fakeApi({
    'GET /shifts/current': { body: { required: true, shift: { id: 4, openedAt: '2026-12-21T12:00:00Z', floatCents: 0, saleCount: 2 } } },
    'POST /tickets': () => (cut ? CUT() : { status: 201, body: TICKET }),
    'POST /shifts/4/close': { body: {} },
  })
  await render(<CountDrawer />, { wrapper: wrap() })
  const close = await screen.findByRole('button', { name: 'Fermer et comparer' })
  await fireEvent.press(close)
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Ventes à envoyer', expect.stringMatching(/Fermez la caisse après/)))
  expect(calls.some((c) => c.path === '/shifts/4/close')).toBe(false)

  cut = false
  await fireEvent.press(close)
  await waitFor(() => expect(calls.some((c) => c.path === '/shifts/4/close')).toBe(true))
  const order = calls.filter((c) => c.method === 'POST').map((c) => c.path)
  expect(order.lastIndexOf('/tickets')).toBeLessThan(order.indexOf('/shifts/4/close'))
  expect(waiting()).toEqual([])
})
