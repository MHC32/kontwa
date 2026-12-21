import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import type { Product } from '../../shared/basket'
import { formatHtg } from '../../shared/money'
import Sell from '../src/app/vendeur'
import Checkout from '../src/app/vendeur/encaisser'
import { BasketProvider } from '../src/lib/basket'
import { SessionProvider, useSession } from '../src/lib/session'
import { fakeApi, keystore, push, replace } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const item = (over: Partial<Product>): Product => ({
  id: 1,
  name: 'Riz 5 lb',
  categoryId: 1,
  barcode: null,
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
  ...over,
})

/** A seller whose PIN was just accepted. */
function Signed({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  return shift ? children : null
}
// No cache timer (gcTime) to hold Jest open after the last test.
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
  push.mockClear()
  replace.mockClear()
})

const CASH = { id: 1, name: 'Espèces', kind: 'cash', roundingStepCents: 500, roundingRule: 'nearest', asksPhone: false }

test('cash: the customer hands 1 000, the change is said, and the sale goes once to the API', async () => {
  const calls = fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [item({})] } },
    'GET /payment-methods': { body: { paymentMethods: [CASH] } },
    'POST /tickets': {
      status: 201,
      body: { id: 9, code: 'A-9', createdAt: '2026-12-21T14:32:00Z', totalCents: 66_000, changeCents: 34_000, items: [], payments: [] },
    },
  })
  await render(
    <>
      <Sell />
      <Checkout />
    </>,
    { wrapper: wrap },
  )
  const rice = await screen.findByRole('button', { name: /^Riz 5 lb/ })
  await fireEvent.press(rice)
  await fireEvent.press(rice)
  // 2 × 300 HTG and 10 % tax: 660 HTG, already a round amount for the cash step.
  expect(await screen.findByLabelText(`À payer : ${formatHtg(66_000)}`)).toBeOnTheScreen()
  await fireEvent.press(screen.getByRole('button', { name: formatHtg(100_000) }))
  expect(screen.getByText(formatHtg(34_000))).toBeOnTheScreen()

  await fireEvent.press(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/vendeur/recu'))
  const sent = calls.filter((c) => c.path === '/tickets')
  expect(sent).toHaveLength(1)
  expect(sent[0]!.token).toBe('shift-token')
  expect(sent[0]!.body).toMatchObject({ items: [{ productId: 1, quantity: 2 }], payments: [{ methodId: 1, tenderedCents: 100_000 }] })
  expect((sent[0]!.body as { clientId: string }).clientId).toMatch(/^[0-9a-f-]{36}$/)
})
