import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { CategoriesPage } from './CategoriesPage'
import type { Item } from './catalog'
import { ItemPage } from './ItemPage'
import { ItemsPage } from './ItemsPage'

const RICE: Item = {
  id: 1,
  name: 'Riz 5 lb',
  categoryId: 4,
  categoryName: 'Épicerie',
  categoryColor: '#d97706',
  priceCents: 75_000,
  costCents: 60_000,
  soldBy: 'unit',
  sku: 'RIZ-5LB',
  barcode: null,
  trackStock: true,
  lowStockAt: 10,
  stock: 40,
  archived: false,
  low: false,
  sold: true,
}
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function setup(path: string, change: () => Response = () => reply({ id: 9 })) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return change()
    if (url === '/api/categories') return reply({ categories: [{ id: 4, name: 'Épicerie', color: '#d97706' }] })
    if (url.startsWith('/api/store/products?')) return reply({ products: [RICE], nextAfter: null })
    return reply(RICE)
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter(
    [
      { path: '/articles', element: <ItemsPage /> },
      { path: '/articles/categories', element: <CategoriesPage /> },
      { path: '/articles/nouveau', element: <ItemPage /> },
      { path: '/articles/:id', element: <ItemPage /> },
    ],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const changes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => ({ call: `${init?.method} ${url}`, body: init?.body ? JSON.parse(String(init.body)) : undefined }))
  const lastList = () =>
    fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.startsWith('/api/store/products?'))
      .at(-1)
  return { changes, lastList, router, user: userEvent.setup() }
}

it('lists items and filters through the address', async () => {
  const { user, lastList, router } = setup('/articles')
  expect(await screen.findByRole('link', { name: 'Riz 5 lb' })).toHaveAttribute('href', '/articles/1')
  await user.selectOptions(screen.getByLabelText('Statut'), 'low')
  expect(lastList()).toBe('/api/store/products?status=low')
  expect(router.state.location.search).toBe('?status=low')
})

it('creates an item in cents, after the browser refused an incomplete form', async () => {
  const { user, changes, router } = setup('/articles/nouveau')
  const create = await screen.findByRole('button', { name: 'Créer l’article' })
  await user.type(screen.getByLabelText('Nom'), 'Bière locale')
  await user.click(create)
  expect(changes()).toEqual([]) // no price yet
  await user.type(screen.getByLabelText(/Prix de vente/), '1 150,5')
  await user.type(screen.getByLabelText(/Coût d’achat/), '900')
  expect(screen.getByText(/Marge : 250,50/)).toBeInTheDocument()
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

it('sends a stock movement, not the resulting stock', async () => {
  const { user, changes } = setup('/articles/1', () => reply({ stock: 37 }))
  await user.click(await screen.findByRole('button', { name: 'Ajuster le stock' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.selectOptions(dialog.getByLabelText('Raison'), 'out')
  await user.type(dialog.getByLabelText('Quantité'), '1,5')
  expect(dialog.getByRole('button', { name: 'Enregistrer' })).toBeDisabled() // sold by unit
  await user.clear(dialog.getByLabelText('Quantité'))
  await user.type(dialog.getByLabelText('Quantité'), '3')
  expect(dialog.getByText('37')).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([{ call: 'POST /api/store/products/1/stock', body: { add: -3 } }])
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('creates a category, and warns before deleting one', async () => {
  const { user, changes } = setup('/articles/categories', () => reply(null, 204))
  await user.click(await screen.findByRole('button', { name: 'Nouvelle catégorie' }))
  await user.type(screen.getByLabelText('Nom'), 'Hygiène')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await user.click(await screen.findByRole('button', { name: 'Supprimer Épicerie' }))
  expect(screen.getByText(/restent en vente/)).toBeInTheDocument()
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
  expect(changes()).toEqual([
    { call: 'POST /api/categories', body: { name: 'Hygiène', color: '#2563eb' } },
    { call: 'DELETE /api/categories/4', body: undefined },
  ])
})
