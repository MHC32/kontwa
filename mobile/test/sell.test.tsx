import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import type { Product } from '../../shared/basket'
import Sell from '../src/app/vendeur'
import BasketScreen from '../src/app/vendeur/panier'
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
// No cache timer (gcTime) to hold Jest open after the last test. Kept here: a test may ask again, as a sale does.
let client: QueryClient
const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>
    <SessionProvider>
      <Signed>
        <BasketProvider>{children}</BasketProvider>
      </Signed>
    </SessionProvider>
  </QueryClientProvider>
)

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  push.mockClear()
  replace.mockClear()
})

test('touched twice, an item counts twice with its tax; one less from the basket, and the bar follows', async () => {
  const calls = fakeApi({
    'GET /categories': { body: { categories: [{ id: 1, name: 'Épicerie', color: null }] } },
    'GET /products?limit=100&search=': {
      body: { products: [item({}), item({ id: 2, name: 'Griot', modifierIds: [4] })] },
    },
  })
  await render(
    <>
      <Sell />
      <BasketScreen />
    </>,
    { wrapper: wrap },
  )
  const rice = await screen.findByRole('button', { name: /^Riz 5 lb/ })
  await fireEvent.press(rice)
  await fireEvent.press(rice)
  // 2 × 300 HTG, and 10 % on top.
  expect(screen.getByRole('button', { name: /Panier : 2 articles, 660,00\sHTG/ })).toBeOnTheScreen()
  // Its extras are asked in the next step: until then it cannot go in.
  expect(screen.getByRole('button', { name: /^Griot.*bientôt/ })).toBeDisabled()

  await fireEvent.press(screen.getByRole('button', { name: 'Un Riz 5 lb de moins' }))
  expect(screen.getByRole('button', { name: /Panier : 1 article, 330,00\sHTG/ })).toBeOnTheScreen()
  expect(calls.every((c) => c.token === 'shift-token')).toBe(true)

  await fireEvent.press(screen.getByRole('button', { name: /Panier :/ }))
  expect(push).toHaveBeenCalledWith('/vendeur/panier')
})

test('a shift the API no longer knows sends the seller back to the PIN', async () => {
  const expired = { status: 401, body: { error: { code: 'unauthorized', message: 'Session expirée' } } }
  fakeApi({ 'GET /categories': expired, 'GET /products?limit=100&search=': expired })
  await render(<Sell />, { wrapper: wrap })
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/vendeur/pin'))
})

test('the bell says how many are new and opens the list', async () => {
  fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [] } },
    'GET /notifications/count': { body: { unread: 3 } },
  })
  await render(<Sell />, { wrapper: wrap })
  await fireEvent.press(await screen.findByRole('button', { name: 'Notifications, 3 nouvelles' }))
  expect(push).toHaveBeenCalledWith('/vendeur/notifications')
})

test('a shop that asks for a drawer sends "Encaisser" to opening it first', async () => {
  fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [item({})] } },
    'GET /shifts/current': { body: { required: true, shift: null } },
  })
  await render(<Sell />, { wrapper: wrap })
  await fireEvent.press(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await waitFor(async () => {
    push.mockClear()
    await fireEvent.press(screen.getByRole('button', { name: 'Encaisser' }))
    expect(push).toHaveBeenCalledWith('/vendeur/ouvrir')
  })
})

const RICE = item({})
const OIL = item({ id: 2, name: 'Huile', favorite: true })
const FAVORITES = 'GET /products?limit=100&search=&favorite=true'

test('the till opens on the favorites, the first tab, and "Tout" shows the rest', async () => {
  fakeApi({
    'GET /categories': { body: { categories: [{ id: 1, name: 'Épicerie', color: null }] } },
    'GET /products?limit=100&search=': { body: { products: [RICE, OIL] } },
    [FAVORITES]: { body: { products: [OIL] } },
  })
  await render(<Sell />, { wrapper: wrap })
  expect(await screen.findByRole('button', { name: /^Huile/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Favoris' })).toBeSelected()
  expect(screen.queryByRole('button', { name: /^Riz 5 lb/ })).toBeNull()
  // The favorites first, then everything, then the categories.
  const tabs = screen.getAllByRole('button', { name: /^(Favoris|Tout|Épicerie)$/ })
  expect(tabs).toEqual(['Favoris', 'Tout', 'Épicerie'].map((name) => screen.getByRole('button', { name })))

  await fireEvent.press(screen.getByRole('button', { name: 'Tout' }))
  expect(await screen.findByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Tout' })).toBeSelected()
})

test('a shop without any favorite has no such tab: the till opens on "Tout"', async () => {
  fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [RICE, item({ id: 2, name: 'Huile' })] } },
    [FAVORITES]: { body: { products: [] } },
  })
  await render(<Sell />, { wrapper: wrap })
  expect(await screen.findByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: /^Huile/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Tout' })).toBeSelected()
  expect(screen.queryByRole('button', { name: 'Favoris' })).toBeNull()
})

test('the favorites gone during the day, the tab goes with them and the till is back on "Tout"', async () => {
  let favorites = [OIL]
  fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [RICE, OIL] } },
    [FAVORITES]: () => ({ body: { products: favorites } }),
  })
  await render(<Sell />, { wrapper: wrap })
  // Chosen again by hand: the tab goes all the same.
  await fireEvent.press(await screen.findByRole('button', { name: 'Tout' }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Favoris' }))
  expect(screen.queryByRole('button', { name: /^Riz 5 lb/ })).toBeNull()

  favorites = []
  await act(() => client.invalidateQueries({ queryKey: ['products'] })) // what each sale does
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Favoris' })).toBeNull())
  expect(screen.getByRole('button', { name: 'Tout' })).toBeSelected()
  expect(await screen.findByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
})

test('a search from the favorites looks through the whole shop', async () => {
  const calls = fakeApi({
    'GET /categories': { body: { categories: [] } },
    'GET /products?limit=100&search=': { body: { products: [RICE, OIL] } },
    'GET /products?limit=100&search=riz': { body: { products: [RICE] } },
    [FAVORITES]: { body: { products: [OIL] } },
  })
  await render(<Sell />, { wrapper: wrap })
  await screen.findByRole('button', { name: /^Huile/ })
  await fireEvent.changeText(screen.getByLabelText('Article ou code-barres'), 'riz')
  // The answer of the search is in: not a favorite, and found all the same. The tab stays, the search is the whole shop's.
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Huile/ })).toBeNull())
  expect(screen.getByRole('button', { name: /^Riz 5 lb/ })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Favoris' })).toBeSelected()
  expect(calls.some((c) => c.path === '/products?limit=100&search=riz')).toBe(true)
})
