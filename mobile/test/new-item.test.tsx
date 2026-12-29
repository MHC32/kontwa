import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactElement, type ReactNode, useEffect } from 'react'
import { Alert, Text } from 'react-native'
import NewItem from '../src/app/vendeur/nouvel-article'
import Scan from '../src/app/vendeur/scanner'
import { BasketProvider, useBasket } from '../src/lib/basket'
import { NO_NETWORK, photoSize, spaced, suggestName } from '../src/lib/new-item'
import { remembered } from '../src/lib/offline'
import { SessionProvider, useSession } from '../src/lib/session'
import { SHELF } from '../src/lib/shelf'
import { type Call, camera, fakeApi, keystore, params, replace, sqlite } from './fakes'

// Screens 36 and 37: a code in no item, and the item made from it at the till.

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const CODE = '7501031311309'
const OFF = `GET /api/v2/product/${CODE}.json?fields=product_name_fr,product_name,quantity`
const FOUND = `GET /products?limit=5&search=${CODE}`
const JUICE = {
  id: 41,
  name: 'Jus de mangue 1 L',
  categoryId: 2,
  barcode: CODE,
  soldBy: 'unit',
  priceCents: 22_500,
  stock: 12,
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
const SHELVES = {
  categories: [
    { id: 1, name: 'Épicerie', color: null },
    { id: 2, name: 'Boissons', color: null },
  ],
}

/** What is in the basket, under the screen. */
function Basket() {
  const { lines } = useBasket()
  return <Text>{lines.map((l) => `${l.quantity} × ${l.item.name}`).join(', ') || 'Panier vide'}</Text>
}
function Signed({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'manager' } }), [start])
  return shift ? children : null
}
const show = (element: ReactElement) =>
  render(element, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <BasketProvider>
            <Signed>
              {children}
              <Basket />
            </Signed>
          </BasketProvider>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }))
const made = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path === '/store/products')
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})

beforeEach(() => {
  keystore.clear()
  keystore.set('kontwa.till', JSON.stringify(TILL))
  sqlite.clear()
  replace.mockClear()
  alert.mockClear()
  camera.takePictureAsync.mockClear()
  params.current = { code: CODE }
})

const scanApi = (rights: string[]) =>
  fakeApi({ 'GET /me': { body: { rights } }, [`GET /products?limit=5&search=${CODE}`]: { body: { products: [] } } })
const scanUnknown = async () => {
  await show(<Scan />)
  await act(async () => {}) // the rights are read
  await act(async () => camera.scan(CODE))
}

test('screen 36: a code in no item, for someone with the right to change items, offers to create it', async () => {
  scanApi(['items'])
  await scanUnknown()
  expect(await screen.findByText("Ce code n'est dans aucun article")).toBeOnTheScreen()
  expect(screen.getByText('7 501031 311309')).toBeOnTheScreen()
  expect(screen.getByText(/Vous pouvez créer l'article tout de suite/)).toBeOnTheScreen()
  await press("Créer l'article")
  expect(replace).toHaveBeenCalledWith(`/vendeur/nouvel-article?code=${CODE}`)

  // "Scanner encore": the camera reads again, and the same code says the same.
  await press('Scanner encore')
  expect(await screen.findByText('Les articles s’ajoutent au panier.')).toBeOnTheScreen()
})

test('without the right, the code is only said to be unknown: nothing to create', async () => {
  scanApi(['cash'])
  await scanUnknown()
  expect(await screen.findByText(`Aucun article avec le code ${CODE}`)).toBeOnTheScreen()
  expect(screen.queryByText("Ce code n'est dans aucun article")).toBeNull()
})

test('without network, a code unknown to the shelf kept on the phone is said, and creating is refused there already', async () => {
  await remembered(1, SHELF, async () => ({ products: [] }))
  const calls = fakeApi({ 'GET /me': { body: { rights: ['items'] } } })
  await show(<Scan />)
  // The right must be known before the network goes: wait for /me, then let React Query publish its answer
  // (it does so on a timer), however loaded the machine is.
  await waitFor(() => expect(calls.some((c) => c.path === '/me')).toBe(true))
  await act(() => new Promise((done) => setTimeout(done, 0)))
  globalThis.fetch = jest.fn(async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch
  await act(async () => camera.scan(CODE))
  expect(await screen.findByText(new RegExp(NO_NETWORK.slice(0, 30)))).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: "Créer l'article" })).toBeDisabled()
})

const itemApi = (extra: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    'GET /me': { body: { rights: ['items'] } },
    'GET /categories': { body: SHELVES },
    [OFF]: { body: { status: 1, product: { product_name_fr: 'Jus de mangue', quantity: '1 L' } } },
    'POST /store/products': { status: 201, body: { id: 41 } },
    'PUT /store/products/41/photo': { body: { photoId: 'p-41' } },
    'GET file:///photo.jpg': { body: 'jpeg' },
    [FOUND]: { body: { products: [JUICE] } },
    ...extra,
  })
const fill = async () => {
  await fireEvent.changeText(screen.getByLabelText('Prix de vente'), '225')
  await fireEvent.changeText(screen.getByLabelText('Stock de départ'), '12')
  await press('Boissons')
}

test('screen 37: the name comes from Open Food Facts, the photo from the camera; the item made goes into the basket', async () => {
  const calls = itemApi()
  await show(<NewItem />)
  expect(await screen.findByDisplayValue('Jus de mangue 1 L')).toBeOnTheScreen()
  expect(screen.getByText('Proposé')).toBeOnTheScreen()
  expect(screen.getByText('Trouvé dans Open Food Facts, vous pouvez le changer')).toBeOnTheScreen()
  expect(screen.getByText('7 501031 311309')).toBeOnTheScreen()
  expect(screen.getByText('Scanné')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: "Créer l'article" })).toBeDisabled() // no price yet

  await press('Prendre une photo')
  await act(async () => {})
  expect(camera.props.pictureSize).toBe('1280x720')
  await press('Prendre la photo')
  expect(await screen.findByText('Photo prise')).toBeOnTheScreen()
  expect(camera.takePictureAsync).toHaveBeenCalledWith({ quality: 0.7 })

  await fill()
  await press("Créer l'article")
  await act(async () => {})
  expect(made(calls).map((c) => c.body)).toEqual([
    {
      name: 'Jus de mangue 1 L',
      priceCents: 22_500,
      stock: 12,
      categoryId: 2,
      barcode: CODE,
      soldBy: 'unit',
      trackStock: true,
      costCents: null,
      sku: null,
      lowStockAt: null,
    },
  ])
  const photo = calls.find((c) => c.method === 'PUT' && c.path === '/store/products/41/photo')
  expect(photo?.body).toBeInstanceOf(Blob)
  expect(screen.getByText('1 × Jus de mangue 1 L')).toBeOnTheScreen()
  expect(replace).toHaveBeenCalledWith('/vendeur/scanner')
  expect(alert).not.toHaveBeenCalled()
})

test('a name the seller types is theirs: the proposal neither comes back nor is said to be one', async () => {
  itemApi()
  await show(<NewItem />)
  const box = await screen.findByDisplayValue('Jus de mangue 1 L')
  await fireEvent.changeText(box, 'Jus Tropico mangue')
  expect(screen.getByDisplayValue('Jus Tropico mangue')).toBeOnTheScreen()
  expect(screen.queryByText('Proposé')).toBeNull()
})

test('a code Open Food Facts does not know leaves the name empty, without an error', async () => {
  itemApi({ [OFF]: { status: 404, body: { status: 0, status_verbose: 'product not found' } } })
  await show(<NewItem />)
  expect(await screen.findByPlaceholderText('Le nom de l’article')).toHaveDisplayValue('')
  expect(screen.queryByText('Proposé')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  // Known, but with no name: the same.
  itemApi({ [OFF]: { body: { status: 1, product: { product_name: '' } } } })
  expect(await suggestName(CODE)).toBe('')
})

test('Open Food Facts too slow, or no network: no name, and nothing else waits', async () => {
  const before = AbortSignal.timeout
  AbortSignal.timeout = (ms: number) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('slow', 'TimeoutError')), ms)
    return controller.signal
  }
  // An answer that never comes: only the timer ends it.
  globalThis.fetch = jest.fn(
    (_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
  ) as unknown as typeof fetch
  try {
    expect(await suggestName(CODE, 20)).toBe('')
  } finally {
    AbortSignal.timeout = before
  }
  globalThis.fetch = jest.fn(async () => Promise.reject(new TypeError('Network request failed'))) as unknown as typeof fetch
  expect(await suggestName(CODE)).toBe('')
  // A QR code or a shop's own code is not asked at all.
  expect(await suggestName('KW1.abc')).toBe('')
})

test('without network the item is not made: it is said, and the form stays as typed', async () => {
  const calls = itemApi({
    'POST /store/products': () => {
      throw new TypeError('Network request failed')
    },
  })
  await show(<NewItem />)
  await screen.findByDisplayValue('Jus de mangue 1 L')
  await fill()
  await press("Créer l'article")
  expect(await screen.findByText(NO_NETWORK)).toBeOnTheScreen()
  expect(made(calls)).toHaveLength(1)
  expect(replace).not.toHaveBeenCalled()
  expect(screen.getByText('Panier vide')).toBeOnTheScreen()
  expect(screen.getByDisplayValue('225')).toBeOnTheScreen()
})

test('a first answer lost with the network: the next try finds the item by its code; a photo that does not leave is said', async () => {
  let first = true
  const calls = itemApi({
    'POST /store/products': () => {
      if (first) {
        first = false
        throw new TypeError('Network request failed') // made on the server, the answer lost
      }
      return { status: 409, body: { error: { code: 'barcode_taken', message: 'Ce code-barres est déjà utilisé' } } }
    },
    'PUT /store/products/41/photo': { status: 500 },
  })
  await show(<NewItem />)
  await screen.findByDisplayValue('Jus de mangue 1 L')
  await press('Prendre une photo')
  await press('Prendre la photo')
  await screen.findByText('Photo prise')
  await fill()
  await press("Créer l'article")
  expect(await screen.findByText(NO_NETWORK)).toBeOnTheScreen()
  await press("Créer l'article")
  await act(async () => {})
  expect(made(calls)).toHaveLength(2)
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1) // the photo goes to the item found, number 41
  expect(alert).toHaveBeenCalledWith('Article créé sans sa photo', expect.stringMatching(/back-office/))
  expect(screen.getByText('1 × Jus de mangue 1 L')).toBeOnTheScreen()
  expect(replace).toHaveBeenCalledWith('/vendeur/scanner')
})

test('on a first try, a code already taken is another item’s: the API’s no is said, nothing is taken over', async () => {
  const calls = itemApi({
    'POST /store/products': {
      status: 409,
      body: { error: { code: 'barcode_taken', message: 'Ce code-barres est déjà utilisé par un autre article, peut-être archivé' } },
    },
  })
  await show(<NewItem />)
  await screen.findByDisplayValue('Jus de mangue 1 L')
  await fill()
  await press("Créer l'article")
  expect(await screen.findByText(/peut-être archivé/)).toBeOnTheScreen()
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
  expect(replace).not.toHaveBeenCalled()
  expect(screen.getByText('Panier vide')).toBeOnTheScreen()
})

test('a new category typed and not yet sent is made first, and the item goes on it', async () => {
  const calls = itemApi({ 'POST /categories': { status: 201, body: { id: 9, name: 'Jus', color: '#9fcf8a' } } })
  await show(<NewItem />)
  await screen.findByDisplayValue('Jus de mangue 1 L')
  await fireEvent.changeText(screen.getByLabelText('Prix de vente'), '225')
  await press('+ Nouvelle')
  await fireEvent.changeText(screen.getByLabelText('Nouvelle catégorie'), ' Jus ')
  await press("Créer l'article")
  await act(async () => {})
  expect(calls.filter((c) => c.path === '/categories' && c.method === 'POST').map((c) => c.body)).toEqual([{ name: 'Jus', color: '#f2d95c' }])
  expect(made(calls).map((c) => (c.body as { categoryId: number }).categoryId)).toEqual([9])
  expect(replace).toHaveBeenCalledWith('/vendeur/scanner')
})

test('an item made but not found back by the till is said: scan it to sell it', async () => {
  itemApi({ [FOUND]: { body: { products: [] } } })
  await show(<NewItem />)
  await screen.findByDisplayValue('Jus de mangue 1 L')
  await fill()
  await press("Créer l'article")
  await act(async () => {})
  expect(alert).toHaveBeenCalledWith('Article créé', 'Scannez-le pour l’ajouter au panier.')
  expect(screen.getByText('Panier vide')).toBeOnTheScreen()
})

test('without the right to change items, the screen makes nothing', async () => {
  const calls = itemApi({ 'GET /me': { body: { rights: ['cash'] } } })
  await show(<NewItem />)
  expect(await screen.findByText(/Vous n’avez pas le droit de créer un article/)).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: "Créer l'article" })).toBeNull()
  expect(made(calls)).toHaveLength(0)
})

test('the photo is taken near 800 px, and the code is printed as under its bars', () => {
  expect(photoSize(['4000x3000', '640x480', '1280x720', '1024x768'])).toBe('1024x768')
  expect(photoSize(['320x240', '640x480'])).toBe('640x480')
  expect(photoSize([])).toBeUndefined()
  expect(spaced(CODE)).toBe('7 501031 311309')
  expect(spaced('12345678')).toBe('12345678')
})
