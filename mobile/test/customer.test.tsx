import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Text } from 'react-native'
import CustomerHome from '../src/app/client'
import Purchases from '../src/app/client/achats'
import Pay from '../src/app/client/payer'
import { CustomerProvider, useCustomer } from '../src/lib/customer'
import { byDay } from '../src/lib/days'
import { payCode, windowAt } from '../src/lib/pay-code'
import { SessionProvider } from '../src/lib/session'
import { codeIn, LinkPhone } from '../src/ui/LinkPhone'
import { fakeApi, hardware, keystore, replace } from './fakes'

const PHONE = { phoneId: 42, token: 'phone-token', secret: 'only-for-tests', lag: 0 }
const SHOP = { customerId: 3, fullName: 'Nadège Démo', points: 860, businessName: 'Boutik Solèy', logoId: null, design: 'soley' }
const CARD = { cardNumber: 'K-1', balanceCents: 155_000, cardStatus: 'active' }
const ME = {
  shops: [
    { ...SHOP, ...CARD },
    { ...SHOP, customerId: 4, businessName: 'Lanmè Kafe', points: -20, design: 'lanme', cardNumber: null, balanceCents: null, cardStatus: null },
  ],
}
const me = () => ({ body: { ...ME, now: Date.now() } })

/** What the layout does: a phone nobody linked shows the one thing to do. */
function Linked({ children }: { children: ReactNode }) {
  return useCustomer().phone ? children : <LinkPhone />
}
const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
    <SessionProvider>
      <CustomerProvider>
        <Linked>{children}</Linked>
      </CustomerProvider>
    </SessionProvider>
  </QueryClientProvider>
)
beforeEach(() => {
  keystore.clear()
  replace.mockClear()
  hardware.beCard.mockClear()
})

test('the shop’s code makes this phone the customer’s, and is kept in the keystore', async () => {
  const calls = fakeApi({
    'POST /customer/link': { status: 201, body: { ...PHONE, now: Date.now() } },
    'GET /customer/me': me(),
  })
  await render(<Text>Accueil client</Text>, { wrapper: wrap })
  await fireEvent.changeText(await screen.findByLabelText('Code du magasin'), 'abcd 2345')
  await fireEvent.press(screen.getByRole('button', { name: 'Lier mon téléphone' }))
  expect(await screen.findByText('Accueil client')).toBeOnTheScreen()
  expect(calls[0]).toMatchObject({ path: '/customer/link', body: { code: 'abcd 2345' }, token: null })
  expect(JSON.parse(keystore.get('kontwa.customer')!)).toMatchObject({ phoneId: 42, token: 'phone-token' })
  expect(codeIn('kontwa://client/lier?code=ABCD2345')).toBe('ABCD2345') // the QR codes of before
  expect(codeIn('https://kontwa.app/client/?code=ABCD2345')).toBe('ABCD2345') // the link an iPhone opens too
})

test('home adds the points of every shop, never the debt of one', async () => {
  keystore.set('kontwa.customer', JSON.stringify(PHONE))
  fakeApi({ 'GET /customer/me': me() })
  await render(<CustomerHome />, { wrapper: wrap })
  expect(await screen.findByText('Bonjou, Nadège')).toBeOnTheScreen()
  expect(screen.getByText('860')).toBeOnTheScreen()
  expect(screen.getByText('2 magasins, 1 carte')).toBeOnTheScreen()
  expect(screen.getByText('Boutik Solèy, 860 pwen')).toBeOnTheScreen()
})

test('paying needs no network: the phone answers with the code of these thirty seconds, and stops on leaving', async () => {
  keystore.set('kontwa.customer', JSON.stringify(PHONE))
  fakeApi({}) // nothing answers
  const { unmount } = await render(<Pay />, { wrapper: wrap })
  await screen.findByText('Utiliser mes points')
  const given = () => hardware.beCard.mock.calls.at(-1)?.[0]
  const window = windowAt(Date.now())
  expect([payCode(PHONE, window, true), payCode(PHONE, window - 1, true)]).toContain(given())
  await fireEvent.press(screen.getByRole('switch', { name: 'Utiliser mes points' }))
  expect(given()).toMatch(/^KW1\.42\.0\./)
  await fireEvent.press(screen.getByRole('button', { name: 'QR code' }))
  expect(given()).toBeNull() // one way at a time
  expect(screen.getByLabelText('Code à montrer au vendeur')).toBeOnTheScreen()
  await unmount()
  expect(given()).toBeNull()
})

test('a phone the shop cut off goes back to the start', async () => {
  keystore.set('kontwa.customer', JSON.stringify(PHONE))
  fakeApi({ 'GET /customer/me': { status: 401, body: { error: { code: 'phone_unknown', message: 'Ce téléphone n’est plus lié' } } } })
  await render(<CustomerHome />, { wrapper: wrap })
  expect(await screen.findByRole('button', { name: 'Lier mon téléphone' })).toBeOnTheScreen()
  await waitFor(() => expect(keystore.has('kontwa.customer')).toBe(false))
})

test('purchases are sorted by the day of the shop', async () => {
  const now = Date.parse('2026-12-21T04:30:00Z') // still the 20th in Port-au-Prince
  const at = (createdAt: string) => ({ createdAt })
  const days = byDay([at('2026-12-21T04:10:00Z'), at('2026-12-20T13:00:00Z'), at('2026-12-19T22:45:00Z'), at('2026-12-15T15:00:00Z')], now)
  expect(days.map((d) => [d.title, d.data.length])).toEqual([
    ['Aujourd’hui', 2],
    ['Hier', 1],
    ['Mardi 15 décembre', 1],
  ])

  keystore.set('kontwa.customer', JSON.stringify(PHONE))
  const bought = {
    id: 1,
    kind: 'sale',
    totalCents: 95_000,
    createdAt: new Date().toISOString(),
    storeName: 'Boutik Solèy',
    address: 'Delmas 33',
    logoId: null,
    points: 19,
  }
  fakeApi({
    'GET /customer/me': me(),
    'GET /customer/purchases': { body: { purchases: [bought], month: { totalCents: 421_000, pointsEarned: 84 } } },
  })
  await render(<Purchases />, { wrapper: wrap })
  expect(await screen.findByText('+19 pwen')).toBeOnTheScreen()
  expect(screen.getByText('+84')).toBeOnTheScreen()
  expect(screen.getByText('950,00 HTG')).toBeOnTheScreen()
})
