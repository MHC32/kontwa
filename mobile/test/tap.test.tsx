import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import type { Product } from '../../shared/basket'
import TapCard from '../src/app/vendeur/carte'
import { BasketProvider, useBasket } from '../src/lib/basket'
import { SessionProvider, useSession } from '../src/lib/session'
import { fakeApi, hardware, keystore, params, push } from './fakes'

const RICE = { id: 1, name: 'Riz 5 lb', priceCents: 95_000, soldBy: 'unit', modifierIds: [], taxes: [] } as unknown as Product
const HOLDER = { customerId: 3, holderName: 'Marie Démo', customerPoints: 200, id: 7, balanceCents: 500_000 }
const METHODS = {
  body: {
    paymentMethods: [
      { id: 1, name: 'Espèces', kind: 'cash', roundingStepCents: null, roundingRule: 'nearest' },
      { id: 2, name: 'Carte', kind: 'store_card', roundingStepCents: null, roundingRule: 'nearest' },
      { id: 3, name: 'Points', kind: 'points', roundingStepCents: null, roundingRule: 'nearest' },
    ],
  },
}
const SALE = { id: 9, code: 'A-9', createdAt: '2026-12-21T19:32:00Z', totalCents: 95_000, changeCents: 0, items: [], payments: [] }
const CODE = `KW1.42.1.${'a'.repeat(22)}`

function Filled({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  const { lines, add, done } = useBasket()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  const empty = lines.length === 0 && !done
  useEffect(() => {
    if (empty) add(RICE)
  }, [empty, add])
  return shift && lines.length ? children : null
}
const show = () =>
  render(<TapCard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <BasketProvider>
            <Filled>{children}</Filled>
          </BasketProvider>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })
const hold = (kind: string, value: string | null) => act(async () => hardware.emit('onTap', { kind, value }))
const sales = (calls: ReturnType<typeof fakeApi>) => calls.filter((c) => c.path === '/tickets').map((c) => c.body)

beforeEach(() => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify({ storeId: 1, name: 'Boutik Solèy', address: null, logoId: null, device: 'dev-token' }))
  push.mockClear()
  params.current = {}
})

test('a card pays the bill; its PIN is asked only when the API wants it', async () => {
  let tries = 0
  const calls = fakeApi({
    'GET /payment-methods': METHODS,
    'POST /store-cards/lookup': { body: HOLDER },
    'POST /tickets': () =>
      ++tries === 1 ? { status: 422, body: { error: { code: 'card_pin_required', message: 'PIN' } } } : { status: 201, body: SALE },
  })
  await show()
  await screen.findByText('Prêt à lire')
  await waitFor(() => expect(calls.some((c) => c.path === '/payment-methods')).toBe(true))
  await hold('unknown', null)
  expect(screen.getByText('Ce n’est pas une carte Kontwa.')).toBeOnTheScreen()

  await hold('card', 'card-token')
  await screen.findByText(/tapez votre PIN/)
  for (const key of ['4', '3', '2', '1']) await fireEvent.press(screen.getByRole('button', { name: key }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
  const [first, second] = sales(calls) as Array<{ clientId: string }>
  expect(first).toMatchObject({ customerId: 3, payments: [{ methodId: 2, amountCents: 95_000, cardToken: 'card-token' }] })
  expect(second).toMatchObject({ payments: [{ methodId: 2, amountCents: 95_000, cardToken: 'card-token', pin: '4321' }] })
  expect(second!.clientId).toBe(first!.clientId) // the same sale, never two
})

test('a phone that asks for its points spends them first, the card pays the rest', async () => {
  const calls = fakeApi({
    'GET /payment-methods': METHODS,
    'POST /phone-taps': { body: { ...HOLDER, token: 'one-sale-token', usePoints: true } },
    'POST /tickets': { status: 201, body: SALE },
  })
  await show()
  await screen.findByText('Prêt à lire')
  await waitFor(() => expect(calls.some((c) => c.path === '/payment-methods')).toBe(true))
  await hold('phone', CODE)
  await waitFor(() => expect(push).toHaveBeenCalledWith('/vendeur/recu'))
  expect(sales(calls)).toMatchObject([
    {
      customerId: 3,
      customerToken: 'one-sale-token', // the same phone: it proves her there, and the API uses it up once
      payments: [
        { methodId: 3, points: 200 },
        { methodId: 2, amountCents: 75_000, cardToken: 'one-sale-token' },
      ],
    },
  ])
})
