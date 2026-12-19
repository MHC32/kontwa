import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { periodRange } from '../lib/period'
import { TicketPage } from './TicketPage'
import { TicketsPage } from './TicketsPage'
import type { Ticket, TicketRow } from './tickets'

const ROW: TicketRow = {
  id: 7,
  code: 'KT-ABC',
  kind: 'sale',
  status: 'completed',
  totalCents: 195_000,
  refundedCents: 0,
  createdAt: '2026-12-18T14:05:00Z',
  employeeName: 'Vendeur Démo',
  methods: ['Espèces'],
}
const TICKET: Ticket = {
  ...ROW,
  roundingCents: 0,
  cancelledAt: null,
  cancelReason: null,
  cancelledByName: null,
  refundOf: null,
  refunds: [],
  items: [
    { productId: 1, name: 'Riz 5 lb', quantity: 2, unitPriceCents: 75_000, lineTotalCents: 150_000, soldBy: 'unit', refundable: 2 },
    { productId: 2, name: 'Huile 1 L', quantity: 1, unitPriceCents: 45_000, lineTotalCents: 45_000, soldBy: 'unit', refundable: 0 },
  ],
  payments: [{ id: 1, name: 'Espèces', kind: 'cash', amountCents: 195_000, tenderedCents: 200_000, changeCents: 5_000 }],
}
const METHODS = [
  { id: 1, name: 'Espèces', kind: 'cash', active: true },
  { id: 3, name: 'MonCash (simulé)', kind: 'mobile', active: true },
]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** `post` answers the cancel and refund calls, in order. */
function setup(path: string, ticket: Ticket = TICKET, post: Response[] = []) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return post.shift() ?? reply({})
    if (url.startsWith('/api/store/tickets'))
      return reply({ tickets: [url.includes('before=') ? { ...ROW, id: 6, code: 'KT-OLD' } : ROW], nextBefore: url.includes('before=') ? null : 7 })
    if (url === '/api/employees') return reply({ employees: [{ id: 1, fullName: 'Vendeur Démo' }] })
    if (url === '/api/payment-methods' || url === '/api/store/payment-methods') return reply({ paymentMethods: METHODS })
    return reply(ticket)
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter(
    [
      { path: '/tickets', element: <TicketsPage /> },
      { path: '/tickets/:id', element: <TicketPage /> },
    ],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const posts = () =>
    fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) }))
  const lastList = () =>
    fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.startsWith('/api/store/tickets'))
      .at(-1)
  return { posts, lastList, router, user: userEvent.setup() }
}

describe('tickets list', () => {
  it('filters through the address, exports the same filters and loads the next page', async () => {
    const { user, lastList, router } = setup('/tickets')
    await screen.findByRole('link', { name: 'KT-ABC' })
    await user.selectOptions(screen.getByLabelText('Type'), 'refund')
    const { from, to } = periodRange('7d')
    expect(lastList()).toBe(`/api/store/tickets?from=${from}&to=${to}&type=refund`)
    expect(router.state.location.search).toBe('?type=refund')
    expect(screen.getByRole('link', { name: 'Exporter en CSV' })).toHaveAttribute('href', `/api/store/tickets.csv?from=${from}&to=${to}&type=refund`)

    await user.click(await screen.findByRole('button', { name: 'Afficher plus' }))
    expect(await screen.findByRole('link', { name: 'KT-OLD' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Afficher plus' })).not.toBeInTheDocument()
  })

  it('searches a code in the whole history, not only the period', async () => {
    const { user, lastList } = setup('/tickets')
    await user.type(await screen.findByRole('searchbox'), 'abc{Enter}')
    await screen.findByRole('link', { name: 'KT-ABC' })
    expect(lastList()).toBe('/api/store/tickets?search=abc')
  })
})

describe('ticket', () => {
  it('cancels only with a reason', async () => {
    const { user, posts } = setup('/tickets/7')
    await user.click(await screen.findByRole('button', { name: 'Annuler la vente' }))
    const confirm = screen.getByRole('button', { name: 'Confirmer l’annulation' })
    expect(confirm).toBeDisabled()
    await user.type(screen.getByLabelText('Motif'), 'Erreur de saisie')
    await user.click(confirm)
    expect(posts()).toEqual([{ url: '/api/tickets/7/cancel', body: { reason: 'Erreur de saisie' } }])
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('refunds what is left, and a retry keeps the same clientId', async () => {
    const { user, posts } = setup('/tickets/7', TICKET, [reply({ error: { code: 'x', message: 'Réseau coupé' } }, 500)])
    await user.click(await screen.findByRole('button', { name: 'Rembourser' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.queryByText('Huile 1 L')).not.toBeInTheDocument() // already refunded
    expect(await dialog.findByRole('option', { name: 'Espèces' })).toBeInTheDocument()
    expect(dialog.queryByRole('option', { name: /MonCash/ })).not.toBeInTheDocument()

    const quantity = dialog.getByRole('spinbutton')
    await user.type(quantity, '3')
    expect(dialog.getByRole('button', { name: 'Rembourser' })).toBeDisabled() // more than sold
    await user.clear(quantity)
    await user.type(quantity, '1')
    await user.click(dialog.getByRole('button', { name: /Rembourser 750,00/ }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('Réseau coupé')
    await user.click(dialog.getByRole('button', { name: /Rembourser 750,00/ }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const [first, second] = posts()
    expect(first).toMatchObject({ url: '/api/tickets/7/refund', body: { methodId: 1, items: [{ productId: 1, quantity: 1 }] } })
    expect(second).toEqual(first)
  })

  it('offers nothing on a cancelled sale, and says who and why', async () => {
    setup('/tickets/7', {
      ...TICKET,
      status: 'cancelled',
      cancelledAt: '2026-12-18T15:00:00Z',
      cancelledByName: 'Patronne Démo',
      cancelReason: 'Doublon',
      items: TICKET.items.map((i) => ({ ...i, refundable: 0 })),
    })
    expect(await screen.findByText(/par Patronne Démo. Motif : Doublon/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Annuler la vente' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rembourser' })).not.toBeInTheDocument()
  })
})
