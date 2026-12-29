import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import type { Product } from '../../shared/basket'
import { formatHtg } from '../../shared/money'
import Sell from '../src/app/vendeur'
import Checkout from '../src/app/vendeur/encaisser'
import MonCash from '../src/app/vendeur/moncash'
import { BasketProvider } from '../src/lib/basket'
import type { SaleBody } from '../src/lib/checkout'
import { MONCASH_WAIT_MS, WHOLE_ONLY } from '../src/lib/mobile'
import { NEEDS_NETWORK } from '../src/lib/offline'
import { SessionProvider, useSession } from '../src/lib/session'
import { type Call, fakeApi, keystore, params, push, replace, sqlite } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const RICE: Product = {
  id: 1,
  name: 'Riz 5 lb',
  categoryId: 1,
  barcode: null,
  soldBy: 'unit',
  priceCents: 95_000,
  stock: 10,
  trackStock: true,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  color: null,
  description: null,
  modifierIds: [],
  taxes: [],
}
const CASH = { id: 1, name: 'Espèces', kind: 'cash', roundingStepCents: 500, roundingRule: 'nearest', asksPhone: false }
const MONCASH = { id: 2, name: 'MonCash', kind: 'mobile', roundingStepCents: null, roundingRule: 'nearest', asksPhone: true }
const TICKET = { id: 9, code: 'A-9', createdAt: '2026-12-29T14:32:00Z', totalCents: 95_000, changeCents: 0, items: [], payments: [] }
const intent = (status: string, id = 5) => ({ id, methodId: 2, amountCents: 95_000, status, providerRef: '17673012345678' })
const CUT = () => {
  throw new TypeError('Network request failed')
}

function Signed({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  return shift ? children : null
}
const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
    <SessionProvider>
      <Signed>
        <BasketProvider>{children}</BasketProvider>
      </Signed>
    </SessionProvider>
  </QueryClientProvider>
)

beforeEach(() => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  sqlite.clear()
  push.mockClear()
  replace.mockClear()
  params.current = {}
  jest.restoreAllMocks()
})

type Answers = Parameters<typeof fakeApi>[0]
const shop = (more: Answers, price = RICE.priceCents) =>
  fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [{ ...RICE, priceCents: price }] } },
    'GET /payment-methods': { body: { paymentMethods: [CASH, MONCASH] } },
    'GET /payment-intents/unused?methodId=2': { body: { intents: [] } },
    ...more,
  })
const asks = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path === '/payment-intents')
const sales = (calls: Call[]) => calls.filter((c) => c.path === '/tickets').map((c) => c.body as SaleBody)

/** The shelf with one item in the basket, and the MonCash screen beside it. */
async function open() {
  await render(
    <>
      <Sell />
      <MonCash />
    </>,
    { wrapper: wrap },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await screen.findByLabelText(`À payer par MonCash : ${formatHtg(95_000)}`)
}
const dial = async (digits: string) => {
  for (const d of digits) await fireEvent.press(screen.getByRole('button', { name: d }))
}
const ask = () => fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))

test('screen 17: the number on the pad, no “00” key, and nothing asked before it is a whole Haitian number', async () => {
  const calls = shop({})
  await open()
  expect(screen.queryByRole('button', { name: '00' })).toBeNull()
  await dial('1888')
  expect(screen.getByLabelText('Numéro MonCash du client : +509 1888')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Envoyer la demande MonCash' })).toBeDisabled()
  await dial('88889') // a ninth digit is not taken
  expect(screen.getByLabelText('Numéro MonCash du client : +509 1888 8888')).toBeOnTheScreen()
  expect(screen.getByRole('alert')).toHaveTextContent('Ce n’est pas un numéro haïtien : il commence par 2, 3, 4 ou 5.')
  await ask()
  await fireEvent.press(screen.getByRole('button', { name: 'Effacer' }))
  expect(screen.getByLabelText('Numéro MonCash du client : +509 1888 888')).toBeOnTheScreen()
  expect(asks(calls)).toHaveLength(0)
})

test('MonCash takes whole gourdes only: a bill with cents is never asked, and the way out is said', async () => {
  const calls = shop({}, 95_050)
  await render(
    <>
      <Sell />
      <MonCash />
    </>,
    { wrapper: wrap },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await dial('37124588')
  expect(await screen.findByRole('alert')).toHaveTextContent(WHOLE_ONLY)
  await ask()
  expect(asks(calls)).toHaveLength(0)
})

test('accepted: one request, the wait, then the sale recorded once with the accepted payment, and the receipt', async () => {
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('accepted') },
    'POST /tickets': { status: 201, body: TICKET },
  })
  await open()
  await dial('37124588')
  const send = screen.getByRole('button', { name: 'Envoyer la demande MonCash' })
  await fireEvent.press(send)
  await fireEvent.press(send) // a second touch while the first is on its way
  expect(await screen.findByText('MonCash a accepté')).toBeOnTheScreen()
  expect(asks(calls)).toHaveLength(1)
  expect(asks(calls)[0]!.body).toEqual({ clientId: expect.any(String), methodId: 2, amountCents: 95_000, phone: '37124588' })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Voir le reçu' })).toBeEnabled())
  expect(sales(calls)).toHaveLength(1)
  expect(sales(calls)[0]!.payments).toEqual([{ methodId: 2, intentId: 5 }])
  expect(screen.getByText(`${formatHtg(95_000)} reçus sur le compte du magasin.`)).toBeOnTheScreen()
  expect(screen.getByText('Référence 17673012345678')).toBeOnTheScreen()
  await fireEvent.press(screen.getByRole('button', { name: 'Voir le reçu' }))
  expect(push).toHaveBeenCalledWith('/vendeur/recu')
})

test('screen 18 waits with the customer’s number, the amount and the time left', async () => {
  shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('pending') },
  })
  await open()
  await dial('37124588')
  await ask()
  expect(await screen.findByRole('header', { name: 'Le client confirme' })).toBeOnTheScreen()
  expect(screen.getByText('MonCash, +509\u00a03712\u00a04588')).toBeOnTheScreen()
  expect(screen.getByText(/^(10:00|9:[45]\d)$/)).toBeOnTheScreen() // a slow machine may have let a few seconds go
})

test('declined: said plainly, and asking again is another request', async () => {
  let next = 5
  const calls = shop({
    'POST /payment-intents': () => ({ status: 201, body: intent('pending', next++) }),
    'GET /payment-intents/5': { body: intent('declined') },
    'GET /payment-intents/6': { body: intent('pending', 6) },
  })
  await open()
  await dial('37124588')
  await ask()
  expect(await screen.findByText('MonCash a refusé')).toBeOnTheScreen()
  expect(sales(calls)).toHaveLength(0)
  await fireEvent.press(screen.getByRole('button', { name: 'Demander encore' }))
  await ask()
  await waitFor(() => expect(asks(calls)).toHaveLength(2))
  const [first, second] = asks(calls).map((c) => (c.body as { clientId: string }).clientId)
  expect(second).not.toBe(first)
})

test('no answer in time: one last question, then “Pas de réponse”, never “not paid”', async () => {
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('pending') },
  })
  await open()
  await dial('37124588')
  await ask()
  await screen.findByRole('header', { name: 'Le client confirme' })
  const asked = calls.filter((c) => c.path === '/payment-intents/5').length
  const later = Date.now() + MONCASH_WAIT_MS + 1000
  jest.spyOn(Date, 'now').mockReturnValue(later)
  expect(await screen.findByText('Pas de réponse de MonCash', {}, { timeout: 5000 })).toBeOnTheScreen()
  expect(calls.filter((c) => c.path === '/payment-intents/5').length).toBeGreaterThan(asked)
  expect(screen.getByText(/rien ne sera perdu/)).toBeOnTheScreen()
  expect(sales(calls)).toHaveLength(0)
  // Asked again: the same request, so a customer who pays late is never asked twice; and a new wait.
  await fireEvent.press(screen.getByRole('button', { name: 'Demander encore' }))
  await ask()
  expect(await screen.findByRole('header', { name: 'Le client confirme' })).toBeOnTheScreen()
  const [first, second] = asks(calls).map((c) => (c.body as { clientId: string }).clientId)
  expect(second).toBe(first)
})

test('cancelled: back to the number; the money paid late shows, and “C’est ce client” records it', async () => {
  let unused: unknown[] = []
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('pending') },
    'GET /payment-intents/unused?methodId=2': () => ({ body: { intents: unused } }),
    'POST /tickets': { status: 201, body: TICKET },
  })
  await open()
  await dial('37124588')
  await ask()
  await screen.findByRole('header', { name: 'Le client confirme' })
  unused = [{ ...intent('accepted'), createdAt: '2026-12-29T14:05:00Z' }]
  await fireEvent.press(screen.getByRole('button', { name: 'Annuler la demande' }))
  expect(await screen.findByRole('button', { name: 'Envoyer la demande MonCash' })).toBeOnTheScreen()
  expect(sales(calls)).toHaveLength(0)
  await fireEvent.press(await screen.findByRole('button', { name: 'C’est ce client' }))
  expect(await screen.findByText('MonCash a accepté')).toBeOnTheScreen()
  await waitFor(() => expect(sales(calls)).toHaveLength(1))
  expect(sales(calls)[0]!.payments).toEqual([{ methodId: 2, intentId: 5 }])
})

test('without network the request is refused with the usual words, and sent again under the same id', async () => {
  let cut = true
  const calls = shop({
    'POST /payment-intents': () => (cut ? CUT() : { status: 201, body: intent('pending') }),
    'GET /payment-intents/5': { body: intent('pending') },
  })
  await open()
  await dial('37124588')
  await ask()
  expect(await screen.findByText(NEEDS_NETWORK)).toBeOnTheScreen()
  cut = false
  await ask()
  expect(await screen.findByRole('header', { name: 'Le client confirme' })).toBeOnTheScreen()
  const [first, second] = asks(calls).map((c) => (c.body as { clientId: string }).clientId)
  expect(second).toBe(first)
})

test('accepted, but the ticket’s answer is lost: “Enregistrer la vente” sends the same sale, with the same payment', async () => {
  let lose = true
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('accepted') },
    'POST /tickets': () => {
      if (!lose) return { status: 200, body: TICKET }
      lose = false
      return CUT()
    },
  })
  await open()
  await dial('37124588')
  await ask()
  expect(await screen.findByText(/L’argent MonCash est reçu : enregistrez la vente encore/)).toBeOnTheScreen()
  expect(push).not.toHaveBeenCalledWith('/vendeur/recu')
  await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer la vente' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Voir le reçu' })).toBeEnabled())
  const [first, second] = sales(calls)
  expect(second!.clientId).toBe(first!.clientId)
  expect(second!.payments).toEqual([{ methodId: 2, intentId: 5 }])
})

test('checkout leads to MonCash, and back to the request while the customer has not answered', async () => {
  shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('pending') },
  })
  await render(
    <>
      <Sell />
      <Checkout />
      <MonCash />
    </>,
    { wrapper: wrap },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await fireEvent.press(await screen.findByRole('button', { name: /^MonCash/ }))
  await fireEvent.press(screen.getAllByRole('button', { name: 'Envoyer la demande MonCash' })[0]!)
  expect(push).toHaveBeenLastCalledWith('/vendeur/moncash')
  await dial('37124588')
  const buttons = screen.getAllByRole('button', { name: 'Envoyer la demande MonCash' })
  await fireEvent.press(buttons.at(-1)!)
  await screen.findByRole('header', { name: 'Le client confirme' })
  await fireEvent.press(await screen.findByRole('button', { name: 'Voir la demande MonCash' }))
  expect(push).toHaveBeenLastCalledWith('/vendeur/moncash?demande=5')
})
