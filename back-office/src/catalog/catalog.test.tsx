import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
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
  idealStock: null,
  stock: 40,
  archived: false,
  low: false,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  description: null,
  color: null,
  modifierIds: [],
  taxIds: [],
  favorite: false,
  composite: false,
  components: [],
  sold: true,
  available: true,
  stores: [{ storeId: 1, name: 'Boutik', stock: 40, lowStockAt: 10, idealStock: null, priceCents: null, available: true }],
}
const LIST = { products: [{ ...RICE, soldThisWeek: 72, categoryCount: 9 }], total: 1, counts: { selling: 13, low: 0, archived: 2 } }
const MODIFIERS = [
  {
    id: 7,
    name: 'Suppléments',
    required: false,
    multiple: true,
    itemCount: 0,
    options: [{ id: 70, name: 'Fromage', priceCents: 10_000 }],
  },
]
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function setup(path: string, change: (url: string) => Response = () => reply({ id: 9 }), item = RICE) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return change(url)
    if (url === '/api/me')
      return reply({
        id: 2,
        fullName: 'Moi',
        role: 'owner',
        rights: EVERY_RIGHT,
        store: { id: 1, name: 'Boutik', address: null, logoId: null },
        stores: [],
      })
    if (url === '/api/modifiers') return reply({ modifiers: MODIFIERS })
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
  await user.click(screen.getByLabelText(/Favori à la caisse/))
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
        idealStock: null,
        stock: 24,
        description: null,
        color: null,
        favorite: true,
        modifierIds: [],
        components: [],
      },
    },
  ])
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/articles'))
})

it('makes a basket out of other items, without a stock or a cost of its own', async () => {
  const { user, changes } = setup('/articles/nouveau')
  await user.type(await screen.findByLabelText('Nom'), 'Panier')
  await user.type(screen.getByLabelText(/Prix de vente/), '2000')
  await user.click(screen.getByRole('button', { name: 'Composer cet article' }))
  const recipe = within(screen.getByRole('dialog', { name: 'Articles qui le composent' }))
  await user.type(await recipe.findByLabelText('Quantité de Riz 5 lb'), '1.5')
  expect(recipe.getByText(/Coût : 900,00 HTG/)).toBeInTheDocument()
  await user.click(recipe.getByRole('button', { name: 'Garder 1 article' }))
  expect(screen.getByText(/1,5 Riz 5 lb\. Coût : 900,00 HTG/)).toBeInTheDocument()
  expect(screen.queryByLabelText('Suivre le stock')).not.toBeInTheDocument()
  await user.click(await screen.findByLabelText('Suppléments (Fromage)'))
  await user.click(screen.getByLabelText('Mangue'))
  await user.click(screen.getByRole('button', { name: 'Créer l’article' }))
  expect(changes()[0]?.body).toMatchObject({
    costCents: null,
    trackStock: false,
    stock: 0,
    color: '#f8b347',
    modifierIds: [7],
    components: [{ productId: 1, quantity: 1.5 }],
  })
})

it('writes a list of extras, keeping the options already there', async () => {
  const { user, changes } = setup('/articles/supplements', () => reply(null, 204))
  await user.click(await screen.findByRole('button', { name: 'Modifier Suppléments' }))
  await user.click(screen.getByRole('button', { name: 'Ajouter un choix' }))
  await user.type(screen.getByLabelText('Choix 2'), 'Avocat')
  await user.type(screen.getByLabelText(/Prix en plus du choix 2/), '75')
  await user.click(screen.getByLabelText('Il faut choisir avant de vendre'))
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() => expect(changes()).toHaveLength(1))
  expect(changes()[0]).toEqual({
    call: 'PUT /api/modifiers/7',
    body: {
      name: 'Suppléments',
      required: true,
      multiple: true,
      options: [
        { id: 70, name: 'Fromage', priceCents: 10_000 },
        { name: 'Avocat', priceCents: 7_500 },
      ],
    },
  })
})

it('shows what a file will change before importing it, and reads the accents of an old spreadsheet', async () => {
  const bad = { created: 0, updated: 0, saved: false, errors: [{ line: 3, message: 'Prix HTG : « cher » n’est pas un nombre' }] }
  const good = { created: 1, updated: 2, saved: false, errors: [] }
  const answers = [bad, good, { ...good, saved: true }]
  const { user, changes } = setup('/articles/fichier', () => reply(answers.shift()))
  const input = await screen.findByLabelText('Fichier CSV')
  await user.upload(input, new File(['Nom;Prix HTG'], 'a.csv', { type: 'text/csv' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Ligne 3. Prix HTG : « cher »')
  expect(screen.queryByRole('button', { name: 'Importer' })).not.toBeInTheDocument()
  await user.upload(input, new File([new Uint8Array([78, 111, 109, 10, 80, 226, 116, 233])], 'b.csv', { type: 'text/csv' }))
  expect(await screen.findByText('1 article à créer, 2 articles à mettre à jour.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Importer' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(changes().map((c) => c.body)).toEqual([
    { csv: 'Nom;Prix HTG', dryRun: true },
    { csv: 'Nom\nPâté', dryRun: true },
    { csv: 'Nom\nPâté', dryRun: false },
  ])
})

it('prints one label per copy, after giving a barcode to the item', async () => {
  const print = vi.fn()
  vi.stubGlobal('print', print)
  const { user, changes } = setup('/articles/etiquettes', () => reply({ products: [{ id: 1, barcode: '2900000000018' }] }))
  await user.type(await screen.findByLabelText('Quantité de Riz 5 lb'), '3')
  await user.click(screen.getByRole('button', { name: 'Leur donner un code-barres' }))
  await vi.waitFor(() => expect(document.querySelectorAll('.print-only svg[aria-label="Code-barres 2900000000018"]')).toHaveLength(3))
  expect(changes()).toEqual([{ call: 'POST /api/store/products/barcodes', body: { productIds: [1] } }])
  await user.click(screen.getByRole('button', { name: 'Imprimer 3 étiquettes' }))
  expect(print).toHaveBeenCalledOnce()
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
  const stores = [
    RICE.stores[0]!,
    { storeId: 2, name: 'Solèy Jacmel', stock: 6, lowStockAt: null, idealStock: null, priceCents: null, available: true },
  ]
  const { user, changes } = setup('/articles/1', () => reply(null, 204), { ...RICE, stores })
  await user.click(await screen.findByRole('button', { name: 'Modifier à Solèy Jacmel' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Solèy Jacmel' }))
  expect(dialog.getByText('Vide : le prix commun, 750,00 HTG.')).toBeInTheDocument()
  await user.type(dialog.getByLabelText(/Prix dans ce magasin/), '800')
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Solèy Jacmel' })).not.toBeInTheDocument())
  expect(changes()).toEqual([
    { call: 'PUT /api/store/products/1/stores/2', body: { priceCents: 80_000, lowStockAt: null, idealStock: null, available: true } },
  ])
})

it('makes ten ahead: one form moves the dish and what goes in it', async () => {
  const dish = { ...RICE, name: 'Pâté', composite: true, components: [{ quantity: 0.1, item: RICE }] }
  const { user, changes } = setup('/articles/1', () => reply({ stock: 50 }), dish)
  expect(await screen.findByRole('checkbox', { name: 'Préparé d’avance' })).toBeChecked()
  expect(screen.getByRole('combobox', { name: 'Raison' })).toHaveDisplayValue('Préparé')
  await user.type(screen.getByLabelText('Quantité'), '10')
  await user.click(screen.getByRole('button', { name: 'Appliquer' }))
  await vi.waitFor(() =>
    expect(changes()).toEqual([
      { call: 'POST /api/stock/productions', body: { clientId: expect.any(String), productId: 1, quantity: 10, undo: false } },
    ]),
  )
})

it('writes the shopping list as a message', async () => {
  LIST.counts.low = 1
  setup('/articles?status=low')
  const link = await screen.findByRole('link', { name: 'Envoyer cette liste sur WhatsApp' })
  LIST.counts.low = 0
  expect(new URL(link.getAttribute('href') ?? '').searchParams.get('text')).toBe('À commander pour Boutik :\n- Riz 5 lb : reste 40')
})

it('takes an item out of the favorites of the till', async () => {
  const { user, changes } = setup('/articles/1', () => reply({ id: 1 }), { ...RICE, favorite: true })
  const favorite = await screen.findByLabelText(/Favori à la caisse/)
  expect(favorite).toHaveAccessibleName(/^Favori à la caisse\s?: dans le premier onglet, sur le web et l’app$/)
  expect(favorite).toBeChecked()
  await user.click(favorite)
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() => expect(changes()[0]?.body).toMatchObject({ favorite: false }))
})
