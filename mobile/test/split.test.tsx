import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import { Alert } from 'react-native'
import type { Product } from '../../shared/basket'
import { formatHtg } from '../../shared/money'
import Sell from '../src/app/vendeur'
import MonCash from '../src/app/vendeur/moncash'
import Split from '../src/app/vendeur/plusieurs'
import { BasketProvider } from '../src/lib/basket'
import type { SaleBody } from '../src/lib/checkout'
import { SessionProvider, useSession } from '../src/lib/session'
import { answered, type Call, fakeApi, keystore, params, push, replace, sqlite } from './fakes'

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
const intent = (status: string, amountCents = 45_000) => ({ id: 5, methodId: 2, amountCents, status, providerRef: '17673012345678' })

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

let alert = jest.spyOn(Alert, 'alert')
beforeEach(() => {
  alert = jest.spyOn(Alert, 'alert') // after the restore above
})
const choose = async (title: string, button: string) => {
  const call = alert.mock.calls.findLast((c) => c[0] === title)!
  await act(async () => call[2]!.find((b) => b.text === button)!.onPress!())
}
const press = async (...keys: string[]) => {
  for (const k of keys) await fireEvent.press(screen.getAllByRole('button', { name: k }).at(0)!)
}
const leftToPay = (cents: number) => expect(screen.getByLabelText(`Reste à payer : ${formatHtg(cents)}`)).toBeOnTheScreen()

/** Screen 19 with 950 HTG in the basket; screen 18 beside it for the MonCash share, when asked. */
async function open(withMonCash = false, total = 95_000, montant = '45000') {
  if (withMonCash) params.current = { montant }
  await render(
    <>
      <Sell />
      <Split />
      {withMonCash && <MonCash />}
    </>,
    { wrapper: wrap },
  )
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await screen.findByLabelText(`Total du ticket : ${formatHtg(total)}`)
}
async function cashShare(...keys: string[]) {
  await fireEvent.press(screen.getByRole('button', { name: '+ Ajouter une part' }))
  await choose('Ajouter une part', 'Espèces')
  await press(...keys)
}

test('500 in cash, the rest by MonCash: “Reste à payer” follows, and one ticket leaves once MonCash accepts', async () => {
  let answer = 'pending'
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': () => ({ body: intent(answer) }),
    'POST /tickets': { status: 201, body: TICKET },
  })
  await open(true)
  await cashShare('5', '0', '0')
  await fireEvent.press(screen.getByRole('button', { name: 'Ajouter la part' }))
  expect(await screen.findByLabelText(`Espèces, ${formatHtg(50_000)}, Reçu`)).toBeOnTheScreen()
  leftToPay(45_000)
  expect(screen.getByRole('button', { name: 'Valider la vente' })).toBeDisabled()

  // The rest goes to MonCash, which asks for exactly what is left.
  await fireEvent.press(screen.getByRole('button', { name: '+ Ajouter une part' }))
  expect(push).toHaveBeenLastCalledWith('/vendeur/moncash?montant=45000')
  await press('3', '7', '1', '2', '4', '5', '8', '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  expect(await screen.findByLabelText(`MonCash, ${formatHtg(45_000)}, Le client confirme…`)).toBeOnTheScreen()
  expect(asks(calls)[0]!.body).toMatchObject({ amountCents: 45_000 })
  // Nothing is paid yet: the ticket waits for MonCash.
  const validate = screen.getByRole('button', { name: 'Valider quand MonCash accepte' })
  expect(validate).toBeDisabled()
  await fireEvent.press(validate)
  expect(sales(calls)).toHaveLength(0)

  answer = 'accepted'
  expect(await screen.findByLabelText(`MonCash, ${formatHtg(45_000)}, Accepté`, {}, { timeout: 8000 })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Retour au paiement' })).toBeOnTheScreen()
  expect(sales(calls)).toHaveLength(0) // a share is recorded with the others, not alone
  leftToPay(0)
  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales(calls)).toHaveLength(1))
  expect(sales(calls)[0]!.payments).toEqual([
    { methodId: 2, intentId: 5 },
    { methodId: 1, tenderedCents: 50_000 },
  ])
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
})

test('a cash share that pays it all says the change, and the sale leaves with cash alone', async () => {
  const calls = shop({ 'POST /tickets': { status: 201, body: TICKET } })
  await open()
  await cashShare('1', '0', '0', '0')
  await fireEvent.press(screen.getByRole('button', { name: 'Ajouter la part' }))
  expect(await screen.findByLabelText(`Espèces, ${formatHtg(100_000)}, Reçu, ${formatHtg(5_000)} à rendre`)).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: '+ Ajouter une part' })).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales(calls)).toHaveLength(1))
  expect(sales(calls)[0]!.payments).toEqual([{ methodId: 1, tenderedCents: 100_000 }])
})

test('a cash share off the coins (503 when the till counts by 5) is refused before MonCash is asked anything', async () => {
  const calls = shop({})
  await open()
  await cashShare('5', '0', '3')
  expect(await screen.findByRole('alert')).toHaveTextContent(/tapez 505,00\sHTG/)
  expect(screen.getByRole('button', { name: 'Ajouter la part' })).toBeDisabled()
  expect(asks(calls)).toHaveLength(0)
})

test('a share taken back no longer counts: “Retirer” asks first', async () => {
  shop({})
  await open()
  await cashShare('5', '0', '0')
  await fireEvent.press(screen.getByRole('button', { name: 'Ajouter la part' }))
  await fireEvent.press(await screen.findByLabelText(`Espèces, ${formatHtg(50_000)}, Reçu`))
  await choose('Retirer cette part ?', 'Retirer')
  expect(screen.queryByLabelText(/^Espèces/)).toBeNull()
  leftToPay(95_000)
})

test('a bill with cents: MonCash asks whole gourdes, and the cash share takes the cents with its rounding', async () => {
  const calls = shop(
    {
      'POST /payment-intents': { status: 201, body: intent('pending') },
      'GET /payment-intents/5': { body: intent('accepted') },
      'POST /tickets': { status: 201, body: TICKET },
    },
    95_050,
  )
  await open(true, 95_050)
  await cashShare('5', '0', '0')
  await fireEvent.press(screen.getByRole('button', { name: 'Ajouter la part' }))
  leftToPay(45_000) // 950,50 is 950 in cash, counted by 5
  await fireEvent.press(screen.getByRole('button', { name: '+ Ajouter une part' }))
  expect(push).toHaveBeenLastCalledWith('/vendeur/moncash?montant=45000')
  await press('3', '7', '1', '2', '4', '5', '8', '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  expect(await screen.findByLabelText(`MonCash, ${formatHtg(45_000)}, Accepté`)).toBeOnTheScreen()
  leftToPay(0)
  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales(calls)).toHaveLength(1))
  expect(sales(calls)[0]!.payments).toEqual([
    { methodId: 2, intentId: 5 },
    { methodId: 1, tenderedCents: 50_000 },
  ])
})

test('MonCash first on a bill with cents: the 0,50 the coins cannot pay closes the ticket with no cash handed over', async () => {
  const calls = shop(
    {
      'POST /payment-intents': { status: 201, body: intent('pending', 95_000) },
      'GET /payment-intents/5': { body: intent('accepted', 95_000) },
      'POST /tickets': { status: 201, body: TICKET },
    },
    95_050,
  )
  await open(true, 95_050, '95000')
  await fireEvent.press(screen.getByRole('button', { name: '+ Ajouter une part' }))
  await choose('Ajouter une part', 'MonCash')
  expect(push).toHaveBeenLastCalledWith('/vendeur/moncash?montant=95000')
  await press('3', '7', '1', '2', '4', '5', '8', '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  expect(await screen.findByLabelText(`MonCash, ${formatHtg(95_000)}, Accepté`)).toBeOnTheScreen()
  // Not the whole bill: screen 18 sends back to this one, which records it.
  expect(screen.getByRole('button', { name: 'Retour au paiement' })).toBeOnTheScreen()
  leftToPay(0)
  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales(calls)).toHaveLength(1))
  expect(sales(calls)[0]!.payments).toEqual([
    { methodId: 2, intentId: 5 },
    { methodId: 1, tenderedCents: 0 },
  ])
})

test('a refused MonCash share pays nothing: the rest is due again, and asking again is another request', async () => {
  let next = 5
  const calls = shop({
    'POST /payment-intents': () => ({ status: 201, body: { ...intent('pending', 95_000), id: next++ } }),
    'GET /payment-intents/5': { body: intent('declined', 95_000) },
    'GET /payment-intents/6': { body: { ...intent('pending', 95_000), id: 6 } },
  })
  await open(true, 95_000, '95000')
  await press('3', '7', '1', '2', '4', '5', '8', '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  expect(await screen.findByText('MonCash a refusé')).toBeOnTheScreen()
  leftToPay(95_000)
  await fireEvent.press(screen.getByRole('button', { name: 'Demander encore' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  await waitFor(() => expect(asks(calls)).toHaveLength(2))
  const [first, second] = asks(calls).map((c) => (c.body as { clientId: string }).clientId)
  expect(second).not.toBe(first)
})

test('a MonCash share cancelled on the API’s side pays nothing: the rest is due again', async () => {
  const calls = shop({
    'POST /payment-intents': { status: 201, body: intent('pending') },
    'GET /payment-intents/5': { body: intent('cancelled') },
  })
  await open(true)
  await press('3', '7', '1', '2', '4', '5', '8', '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Envoyer la demande MonCash' }))
  await answered(calls, '/payment-intents/5')
  expect(await screen.findByRole('button', { name: 'Envoyer la demande MonCash' })).toBeOnTheScreen()
  leftToPay(95_000)
  expect(sales(calls)).toHaveLength(0)
})
