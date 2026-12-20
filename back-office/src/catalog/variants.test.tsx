import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { Family } from './catalog'
import { ItemsPage } from './ItemsPage'
import { combinations, splitValues } from './variants'

const SHIRT: Family = {
  id: 3,
  name: 'T-shirt',
  categoryId: null,
  soldBy: 'unit',
  trackStock: true,
  options: ['Taille'],
  sold: true,
  variants: [{ id: 20, optionValues: ['S'], priceCents: 50_000, costCents: 30_000, stock: 4, photoId: null, archived: false }],
}
const reply = (body: unknown) => new Response(JSON.stringify(body))

function setup(path: string) {
  const sent: Array<{ call: string; body: unknown }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') {
      sent.push({ call: `${init.method} ${url}`, body: JSON.parse(String(init.body)) })
      return reply({ id: 3, ids: [21] })
    }
    if (url === '/api/categories') return reply({ categories: [] })
    if (url === '/api/store/families/3') return reply(SHIRT)
    return reply({ products: [], total: 0, counts: { selling: 0, low: 0, archived: 0 } })
  })
  const router = createMemoryRouter([{ path: '/articles/:id?', element: <ItemsPage /> }], { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { sent, router, user: userEvent.setup() }
}

it('makes every combination, in the order typed, and none while a value is missing', () => {
  expect(splitValues(' S, M ,, s;L')).toEqual(['S', 'M', 'L'])
  expect(
    combinations([
      ['S', 'M'],
      ['Rouge', 'Bleu'],
    ]),
  ).toEqual([
    ['S', 'Rouge'],
    ['S', 'Bleu'],
    ['M', 'Rouge'],
    ['M', 'Bleu'],
  ])
  expect(combinations([['S'], []])).toEqual([])
  expect(combinations([])).toEqual([])
})

it('creates the versions that exist, at the common price unless one has its own', async () => {
  const { user, sent, router } = setup('/articles/variantes')
  await user.type(await screen.findByLabelText('Nom'), 'T-shirt')
  await user.type(screen.getByLabelText(/Prix de vente/), '500')
  await user.type(screen.getByLabelText('Valeurs de l’option 1'), 'S, L')
  await user.click(screen.getByRole('button', { name: 'Ajouter une option' }))
  await user.type(screen.getByLabelText('Valeurs de l’option 2'), 'Rouge, Bleu')
  await user.type(screen.getByLabelText('Prix de L, Rouge'), '600')
  await user.type(screen.getByLabelText('Stock de S, Rouge'), '7')
  await user.click(screen.getByRole('button', { name: 'Retirer L, Bleu' })) // never made in that colour
  await user.click(screen.getByRole('button', { name: 'Créer 3 variantes' }))
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    call: 'POST /api/store/families',
    body: {
      name: 'T-shirt',
      options: ['Taille', 'Couleur'],
      variants: [
        { optionValues: ['S', 'Rouge'], priceCents: 50_000, stock: 7 },
        { optionValues: ['S', 'Bleu'], priceCents: 50_000, stock: 0 },
        { optionValues: ['L', 'Rouge'], priceCents: 60_000, stock: 0 },
      ],
    },
  })
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/articles/famille-3'))
})

it('adds a size to an item, at the price of the last one', async () => {
  const { user, sent } = setup('/articles/famille-3')
  await user.click(await screen.findByRole('button', { name: 'Ajouter une variante' }))
  await user.type(screen.getByLabelText('Taille'), 'XL')
  await user.type(screen.getByLabelText('Stock de départ'), '2')
  await user.click(screen.getByRole('button', { name: 'Ajouter' }))
  expect(sent[0]).toMatchObject({
    call: 'POST /api/store/families/3/variants',
    body: { variants: [{ optionValues: ['XL'], priceCents: 50_000, costCents: 30_000, stock: 2 }] },
  })
})
