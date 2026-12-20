import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { openStore, setOpenStore } from '../lib/open-store'
import { routes } from '../routes'

const SHOPS = [
  { id: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null },
  { id: 2, name: 'Solèy Jacmel', address: null, logoId: null },
]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** An API with two shops, which answers for the one named in X-Store-Id. */
function setup(path: string, { allowed = [1, 2] } = {}) {
  const calls: Array<{ url: string; store: string | undefined }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const store = (init?.headers as Record<string, string> | undefined)?.['X-Store-Id']
    calls.push({ url, store })
    const id = Number(store ?? 1)
    if (!allowed.includes(id)) return reply({ error: { code: 'store_forbidden', message: 'Non' } }, 403)
    if (url === '/api/me')
      return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: SHOPS.find((s) => s.id === id), stores: SHOPS })
    if (url === '/api/stores')
      return reply({ stores: SHOPS.map((s) => ({ ...s, employeeCount: 2, lowCount: s.id === 1 ? 3 : 0, saleCount: 4, netCents: 500_000 * s.id })) })
    return reply({ error: { code: 'x', message: 'Pas utile ici' } }, 500)
  })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { calls, router, user: userEvent.setup() }
}

afterEach(() => setOpenStore(null))

it('shows how each shop is doing today, and opens another one', async () => {
  const { user, router, calls } = setup('/magasins')
  expect(await screen.findByText(/15.000 HTG encaissés aujourd’hui dans 2 magasins/)).toBeInTheDocument()
  const here = screen.getByRole('heading', { name: 'Boutik Solèy' }).closest('article')!
  expect(within(here).getByText('Vous êtes ici')).toBeInTheDocument()
  expect(within(here).getByText('3 articles à commander')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Ouvrir Solèy Jacmel' }))
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'))
  const from = calls.findIndex((c) => c.store === '2')
  // From the switch on, nothing is ever asked for the previous shop.
  await vi.waitFor(() => expect(calls.slice(from).length).toBeGreaterThan(2))
  expect(calls.slice(from).every((c) => c.store === '2')).toBe(true)
  expect(localStorage.getItem('kontwa-open-store')).toBe('2')
})

it('switches from the sign, and forgets the ticket that was open', async () => {
  const { user, router } = setup('/tickets/7?type=refund')
  const [sign] = await screen.findAllByRole('button', { name: /Changer de magasin/ })
  await user.click(sign!)
  await user.click(screen.getAllByRole('button', { name: 'Solèy Jacmel' })[0]!)
  await vi.waitFor(() => expect(router.state.location).toMatchObject({ pathname: '/tickets', search: '' }))
  expect(openStore()).toBe(2)
})

it('falls back to the person’s own shop when the remembered one is not theirs', async () => {
  setOpenStore(2)
  setup('/magasins', { allowed: [1] })
  expect(await screen.findByText('Vous êtes ici')).toBeInTheDocument()
  expect(openStore()).toBeNull()
})
