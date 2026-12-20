import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { routes } from '../routes'

const HERE = { id: 1, name: 'Boutik Solèy', address: null, logoId: null }
const THERE = { id: 2, name: 'Solèy Jacmel', address: null, logoId: null }
const RICE = { id: 1, productId: 1, name: 'Riz 5 lb', soldBy: 'unit', photoId: null, stock: 8, trackStock: true }
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function setup(path: string, answers: Record<string, unknown>) {
  const changes: Array<{ call: string; body: unknown }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api', '')
    if (init?.method && init.method !== 'GET') {
      changes.push({ call: `${init.method} ${path}`, body: init.body ? JSON.parse(String(init.body)) : null })
      return reply({ id: 5 })
    }
    if (path === '/me') return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: HERE, stores: [HERE, THERE] })
    const found = Object.keys(answers).find((start) => path.startsWith(start))
    if (found) return reply(answers[found])
    if (path === '/stock/value') return reply({ costCents: 4_500_000, retailCents: 6_000_000, uncostedCount: 1, toReceiveCount: 0 })
    return reply({ error: { code: 'x', message: 'Pas utile ici' } }, 500)
  })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { changes, router, user: userEvent.setup() }
}

it('explains each movement, and leads to what caused it', async () => {
  const move = {
    ...RICE,
    day: '2026-12-19',
    createdAt: '2026-12-19T15:00:00Z',
    note: null,
    employeeName: 'Rose',
    ticketId: null,
    transferId: null,
    countId: null,
    otherStore: null,
  }
  setup('/stock', {
    '/stock/movements': {
      total: 2,
      productName: null,
      movements: [
        { ...move, id: 2, quantity: -2, stockAfter: 8, reason: 'sale', ticketId: 41 },
        { ...move, id: 1, quantity: 10, stockAfter: 10, reason: 'transfer_in', transferId: 3, otherStore: 'Solèy Jacmel' },
      ],
    },
  })
  expect(await screen.findByRole('link', { name: 'Vente' })).toHaveAttribute('href', '/tickets/41')
  expect(screen.getByText(/de Solèy Jacmel/)).toBeInTheDocument()
  expect(screen.getByText('+10')).toBeInTheDocument()
  expect(screen.getByText(/45.000 HTG à l’achat/)).toBeInTheDocument()
  expect(screen.getByText(/1 article sans coût d’achat ne compte pas/)).toBeInTheDocument()
})

it('never sends more than the shelf holds', async () => {
  const { user, changes } = setup('/stock/transferts/nouveau', {
    '/stock/destinations': { stores: [THERE] },
    '/store/products': { products: [RICE], total: 1, counts: {} },
    '/stock/transfers': { transfers: [] },
  })
  const box = await screen.findByLabelText('Quantité de Riz 5 lb')
  await user.type(box, '50')
  expect(box).toHaveValue(8)
  await user.click(screen.getByRole('button', { name: 'Envoyer 1 article' }))
  await vi.waitFor(() => expect(changes).toHaveLength(1))
  expect(changes[0]).toMatchObject({ call: 'POST /stock/transfers', body: { toStoreId: 2, items: [{ productId: 1, quantity: 8 }] } })
})

it('saves a counted line when leaving it, and only says what was expected afterwards', async () => {
  const progress = { counted: 1, total: 2, gaps: 1, gapCents: -120_000 }
  const { user, changes } = setup('/stock/inventaires/5', {
    '/stock/counts/5': {
      id: 5,
      label: 'Épicerie',
      status: 'open',
      createdAt: '2026-12-19T15:00:00Z',
      closedAt: null,
      createdBy: 'Rose',
      progress,
      items: [
        { ...RICE, categoryName: null, expected: null, counted: null },
        { ...RICE, productId: 2, name: 'Huile', categoryName: null, expected: 10, counted: 8 },
      ],
    },
    '/stock/counts': { counts: [] },
  })
  const sheet = within(await screen.findByRole('dialog', { name: 'Inventaire : Épicerie' }))
  expect(sheet.getByText('Pas compté')).toBeInTheDocument()
  expect(sheet.getByText(/Manque 2, attendu 10/)).toBeInTheDocument()
  expect(sheet.getByText(/1 écart, il manque 1.200 HTG/)).toBeInTheDocument()
  const rice = sheet.getByLabelText('Compté pour Riz 5 lb')
  await user.type(rice, '7,5')
  await user.tab()
  expect(sheet.getByText('Un nombre entier')).toBeInTheDocument()
  expect(changes).toEqual([])
  await user.clear(rice)
  await user.type(rice, '7{Enter}')
  expect(changes).toEqual([{ call: 'PUT /stock/counts/5/items/1', body: { counted: 7 } }])
})
