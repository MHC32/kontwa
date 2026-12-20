import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import type { Item } from './catalog'
import { ItemsPage } from './ItemsPage'

const RICE: Item = {
  id: 1,
  name: 'Riz 5 lb',
  categoryId: 4,
  categoryName: 'Épicerie',
  categoryColor: '#d97706',
  priceCents: 75_000,
  basePriceCents: 75_000,
  costCents: 60_000,
  soldBy: 'unit',
  sku: 'RIZ-5LB',
  barcode: null,
  trackStock: true,
  lowStockAt: 10,
  stock: 40,
  archived: false,
  low: false,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  sold: true,
  available: true,
  stores: [{ storeId: 1, name: 'Boutik', stock: 40, lowStockAt: 10, priceCents: null, available: true }],
}
const LIST = { products: [{ ...RICE, soldThisWeek: 72, categoryCount: 9 }], total: 1, counts: { selling: 13, low: 0, archived: 2 } }
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function setup(path: string, change: (url: string) => Response = () => reply({ id: 9 }), item = RICE) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return change(url)
    if (url === '/api/me')
      return reply({ id: 2, fullName: 'Moi', role: 'owner', store: { id: 1, name: 'Boutik', address: null, logoId: null }, stores: [] })
    if (url === '/api/categories') return reply({ categories: [{ id: 4, name: 'Épicerie', color: '#d97706', itemCount: 1 }] })
    if (url.startsWith('/api/store/products?')) return reply(LIST)
    return reply(item)
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter([{ path: '/articles/:id?', element: <ItemsPage /> }], { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const changes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => ({
        call: `${init?.method} ${url}`,
        body: init?.body instanceof Blob ? 'image' : init?.body ? JSON.parse(String(init.body)) : undefined,
      }))
  const lastList = () =>
    fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.startsWith('/api/store/products?'))
      .at(-1)
  return { changes, lastList, router, user: userEvent.setup() }
}

it('puts the items on their shelf, and filters through the address', async () => {
  const { user, lastList, router } = setup('/articles')
  const tag = await screen.findByRole('link', { name: /Riz 5 lb/ })
  expect(tag).toHaveTextContent(/750 HTG.*40 en stock/)
  expect(screen.getByRole('heading', { name: /Épicerie 9 articles/ })).toBeInTheDocument() // the shelf, not the page
  await user.click(tag)
  expect(await screen.findByRole('dialog', { name: 'Modifier l’article' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Fermer' }))
  await user.click(screen.getByRole('radio', { name: /À commander/ }))
  await vi.waitFor(() => expect(lastList()).toBe('/api/store/products?page=1&limit=24&status=low'))
  expect(router.state.location).toMatchObject({ pathname: '/articles', search: '?status=low' })
})

it('shows the same items in figures', async () => {
  setup('/articles?view=list')
  const row = within(await screen.findByRole('row', { name: /Riz 5 lb/ }))
  expect(row.getAllByRole('cell').map((c) => c.textContent)).toEqual(['Riz 5 lb', 'Épicerie', '750,00', '600,00', '20 %', '72', '40 en stock'])
})

it('creates an item in cents, after the browser refused an incomplete form', async () => {
  const { user, changes, router } = setup('/articles/nouveau')
  const create = await screen.findByRole('button', { name: 'Créer l’article' })
  await user.type(screen.getByLabelText('Nom'), 'Bière locale')
  await user.click(create)
  expect(changes()).toEqual([]) // no price yet
  await user.type(screen.getByLabelText(/Prix de vente/), '1 150,5')
  await user.type(screen.getByLabelText(/Coût d’achat/), '900')
  expect(screen.getByText(/Vous gagnez 250,50 HTG par article/)).toBeInTheDocument()
  await user.clear(screen.getByLabelText('Stock de départ'))
  await user.type(screen.getByLabelText('Stock de départ'), '24')
  await user.click(create)
  expect(changes()).toEqual([
    {
      call: 'POST /api/store/products',
      body: {
        name: 'Bière locale',
        categoryId: null,
        priceCents: 115_050,
        costCents: 90_000,
        soldBy: 'unit',
        sku: null,
        barcode: null,
        trackStock: true,
        lowStockAt: null,
        stock: 24,
      },
    },
  ])
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/articles'))
})

it('edits without sending the stock, and keeps the form when the API refuses', async () => {
  const { user, changes } = setup('/articles/1', () => reply({ error: { code: 'sku_taken', message: 'Cette référence est déjà utilisée' } }, 409))
  const sku = await screen.findByLabelText('Référence')
  expect(screen.getByLabelText('Vendu')).toBeDisabled() // already sold
  await user.clear(sku)
  await user.type(sku, 'HUILE-1L')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('déjà utilisée')
  expect(sku).toHaveValue('HUILE-1L')
  expect(changes()[0]?.call).toBe('PUT /api/store/products/1')
  expect(changes()[0]?.body).not.toHaveProperty('stock')
})

it('sends a stock movement at once, not the resulting stock', async () => {
  const { user, changes } = setup('/articles/1', () => reply({ stock: 37 }))
  await user.selectOptions(await screen.findByLabelText('Raison'), 'loss')
  await user.type(screen.getByLabelText('Quantité'), '1,5')
  expect(screen.getByRole('button', { name: 'Appliquer' })).toBeDisabled() // sold by unit
  await user.clear(screen.getByLabelText('Quantité'))
  await user.type(screen.getByLabelText('Quantité'), '3{Enter}')
  await vi.waitFor(() => expect(screen.getByLabelText('Quantité')).toHaveValue(''))
  expect(changes()).toEqual([{ call: 'POST /api/store/products/1/stock', body: { reason: 'loss', quantity: 3, clientId: expect.any(String) } }]) // Enter did not save the form

  // Three more, the same way: a second loss, not the first one sent again.
  await user.type(screen.getByLabelText('Quantité'), '3{Enter}')
  await vi.waitFor(() => expect(changes()).toHaveLength(2))
  expect(changes()[1]?.body.clientId).not.toBe(changes()[0]?.body.clientId)
})

describe('photo', () => {
  // jsdom draws nothing: what matters here is what is sent, and when.
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1600, height: 900, close: () => {} }))
    URL.createObjectURL = () => 'blob:photo'
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/webp' })))
  })
  afterEach(() => vi.restoreAllMocks())

  it('never creates the item twice when only its photo failed', async () => {
    let photos = 0
    const { user, changes } = setup('/articles/nouveau', (url) =>
      url.endsWith('/photo') && photos++ === 0 ? reply({ error: { code: 'x', message: 'Réseau coupé' } }, 500) : reply({ id: 9 }),
    )
    await user.upload(await screen.findByLabelText('Ajouter une photo'), new File(['x'], 'riz.jpg', { type: 'image/jpeg' }))
    expect(await screen.findByText(/Image prête/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Nom'), 'Maïs')
    await user.type(screen.getByLabelText(/Prix de vente/), '50')
    await user.click(screen.getByRole('button', { name: 'Créer l’article' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Réseau coupé')
    await user.click(screen.getByRole('button', { name: 'Créer l’article' }))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(changes().map((c) => c.call)).toEqual([
      'POST /api/store/products',
      'PUT /api/store/products/9/photo',
      'PUT /api/store/products/9',
      'PUT /api/store/products/9/photo',
    ])
  })

  it('refuses a file that is not a picture', async () => {
    setup('/articles/1')
    const user = userEvent.setup({ applyAccept: false })
    await user.upload(await screen.findByLabelText('Ajouter une photo'), new File(['x'], 'note.pdf', { type: 'application/pdf' }))
    expect(await screen.findByText('Choisissez une image PNG, JPG ou WebP.')).toBeInTheDocument()
  })
})

it('creates a category, and warns before deleting one', async () => {
  const { user, changes } = setup('/articles', () => reply(null, 204))
  await user.click(await screen.findByRole('button', { name: 'Ajouter une catégorie' }))
  await user.type(screen.getByLabelText('Nom'), 'Hygiène')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await user.click(await screen.findByRole('button', { name: 'Renommer Épicerie' }))
  await user.click(screen.getByRole('button', { name: 'Supprimer cette catégorie' }))
  expect(screen.getByText(/restent en vente/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Supprimer' }))
  expect(changes()).toEqual([
    { call: 'POST /api/categories', body: { name: 'Hygiène', color: '#b4c0f0' } },
    { call: 'DELETE /api/categories/4', body: undefined },
  ])
})

it('gives an item its own price in one shop, without touching the common one', async () => {
  const stores = [RICE.stores[0]!, { storeId: 2, name: 'Solèy Jacmel', stock: 6, lowStockAt: null, priceCents: null, available: true }]
  const { user, changes } = setup('/articles/1', () => reply(null, 204), { ...RICE, stores })
  await user.click(await screen.findByRole('button', { name: 'Modifier à Solèy Jacmel' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Solèy Jacmel' }))
  expect(dialog.getByText('Vide : le prix commun, 750,00 HTG.')).toBeInTheDocument()
  await user.type(dialog.getByLabelText(/Prix dans ce magasin/), '800')
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Solèy Jacmel' })).not.toBeInTheDocument())
  expect(changes()).toEqual([{ call: 'PUT /api/store/products/1/stores/2', body: { priceCents: 80_000, lowStockAt: null, available: true } }])
})
