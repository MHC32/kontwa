import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { periodRange } from '../lib/period'
import { NO_TEXTS } from '../receipt/paper'
import { TicketsPage } from './TicketsPage'
import { itemsSummary, type Ticket, type TicketRow } from './tickets'

const ROW: TicketRow = {
  id: 7,
  code: 'KT-ABC',
  kind: 'sale',
  status: 'completed',
  totalCents: 195_000,
  refundedCents: 0,
  createdAt: '2026-12-18T14:05:00Z',
  day: '2026-12-18',
  employeeName: 'Vendeur Démo',
  methods: ['Espèces'],
  items: [
    { name: 'Riz 5 lb', quantity: 2 },
    { name: 'Huile 1 L', quantity: 1 },
  ],
}
const TICKET: Ticket = {
  ...ROW,
  roundingCents: 0,
  discounts: [],
  note: null,
  recordedAt: null,
  customer: null,
  taxes: [],
  cancelledAt: null,
  cancelReason: null,
  cancelledByName: null,
  cancelApprovedByName: null,
  approvedByName: null,
  cardRefundableCents: 0,
  pointsRefundableCents: 0,
  points: null,
  refundOf: null,
  refunds: [],
  items: [
    {
      lineId: 101,
      options: [],
      productId: 1,
      name: 'Riz 5 lb',
      quantity: 2,
      unitPriceCents: 75_000,
      lineTotalCents: 150_000,
      soldBy: 'unit',
      refundable: 2,
      discountCents: 0,
      refundedCents: 0,
      addedTaxes: [],
    },
    {
      lineId: 102,
      options: [],
      productId: 2,
      name: 'Huile 1 L',
      quantity: 1,
      unitPriceCents: 45_000,
      lineTotalCents: 45_000,
      soldBy: 'unit',
      refundable: 0,
      discountCents: 0,
      refundedCents: 45_000,
      addedTaxes: [],
    },
  ],
  payments: [{ id: 1, name: 'Espèces', kind: 'cash', amountCents: 195_000, tenderedCents: 200_000, changeCents: 5_000 }],
}
const METHODS = [
  { id: 1, name: 'Espèces', kind: 'cash', active: true },
  { id: 3, name: 'MonCash (simulé)', kind: 'mobile', active: true },
]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const STORE = { id: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null }
const LIST = {
  tickets: [ROW],
  total: 41,
  counts: { sale: 38, refund: 2, cancelled: 1 },
  netCents: 1_795_000,
  days: [{ day: '2026-12-18', count: 14, netCents: 900_000 }],
}

/** `post` answers the cancel and refund calls, in order. The screen is a phone's: a receipt opens in a sheet. */
function setup(path: string, ticket: Ticket = TICKET, post: Response[] = [], list: object = LIST) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return post.shift() ?? reply({ id: 8 })
    if (url.startsWith('/api/store/tickets')) return reply(list)
    if (url === '/api/employees') return reply({ employees: [{ id: 1, fullName: 'Vendeur Démo' }] })
    if (url === '/api/payment-methods' || url === '/api/store/payment-methods') return reply({ paymentMethods: METHODS })
    if (url === '/api/settings/receipt') return reply({ ...NO_TEXTS, footer: 'Mèsi anpil' })
    if (url === '/api/me') return reply({ id: 2, fullName: 'Moi', role: 'owner', rights: EVERY_RIGHT, email: null, store: STORE })
    return reply(ticket)
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter([{ path: '/tickets/:id?', element: <TicketsPage /> }], { initialEntries: [path] })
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
  it('filters through the address, exports the same filters and goes to the next page', async () => {
    const { user, lastList, router } = setup('/tickets')
    expect(await screen.findByRole('link', { name: /2 Riz 5 lb, Huile 1 L/ })).toHaveAttribute('href', '/tickets/7')
    expect(screen.getByText(/38 ventes pour 17.950 HTG/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Vendredi 18 décembre' })).toBeInTheDocument()
    expect(screen.getByText(/14 tickets/)).toHaveTextContent(/9.000 HTG/) // the whole day, not this page

    await user.click(screen.getByRole('button', { name: 'Page 2' }))
    expect(router.state.location.search).toBe('?page=2')
    await user.click(screen.getByRole('radio', { name: /Remboursés/ }))
    const { from, to } = periodRange('7d')
    await vi.waitFor(() => expect(lastList()).toBe(`/api/store/tickets?from=${from}&to=${to}&type=refund&page=1&limit=20`))
    expect(router.state.location.search).toBe('?type=refund')
    URL.createObjectURL = () => 'blob:csv'
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await user.click(screen.getByRole('button', { name: 'Exporter en CSV' }))
    expect(fetch).toHaveBeenLastCalledWith(`/api/store/tickets.csv?from=${from}&to=${to}&type=refund`, expect.anything())
  })

  it('offers the whole history when a search finds nothing in the period', async () => {
    const none = { tickets: [], total: 0, counts: { sale: 0, refund: 0, cancelled: 0 }, netCents: 0, days: [] }
    const { user, lastList } = setup('/tickets', TICKET, [], none)
    await user.type(await screen.findByRole('searchbox'), 'abc{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Chercher depuis le début' }))
    await vi.waitFor(() => expect(lastList()).toBe('/api/store/tickets?search=abc&page=1&limit=20'))
  })

  it('sums up a long ticket', () => {
    const items = ['Huile', 'Farine', 'Sucre', 'Eau'].map((name, i) => ({ name, quantity: i === 0 ? 2 : 1 }))
    expect(itemsSummary(items)).toBe('2 Huile, Farine et 2 autres')
    expect(itemsSummary(items.slice(0, 3))).toBe('2 Huile, Farine, Sucre')
  })
})

describe('receipt', () => {
  it('sends a refund back to the store card first, and asks how to give only the rest', async () => {
    const { user, posts } = setup('/tickets/7', { ...TICKET, cardRefundableCents: 100_000 })
    await user.click(await screen.findByRole('button', { name: 'Rembourser' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Rembourser' }))
    await user.click(dialog.getByRole('button', { name: 'Plus de Riz 5 lb' }))
    expect(dialog.getByText(/750,00 HTG retournent seuls sur la carte/)).toBeInTheDocument()
    expect(dialog.queryByRole('combobox')).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Plus de Riz 5 lb' }))
    expect(dialog.getByLabelText(/Rendre les 500,00 HTG qui restent en/)).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: /Rembourser 1.500,00/ }))
    expect(posts()[0]?.body).toMatchObject({ methodId: 1, items: [{ productId: 1, quantity: 2 }] })
  })

  it('prints what the customer got, over the list that stays in place', async () => {
    const { user, router } = setup('/tickets/7?type=sale')
    const sheet = await screen.findByRole('dialog', { name: 'Reçu' })
    expect(await within(sheet).findByText('Mèsi anpil')).toBeInTheDocument()
    expect(sheet).toHaveTextContent(/Boutik Solèy.*KT-ABC.*09:05.*2 × Riz 5 lb.*Espèces2.000,00Monnaie rendue50,00/) // Haiti time
    await user.click(within(sheet).getByRole('button', { name: 'Fermer' }))
    expect(router.state.location).toMatchObject({ pathname: '/tickets', search: '?type=sale' })
  })

  it('cancels only with a reason', async () => {
    const { user, posts } = setup('/tickets/7')
    await user.click(await screen.findByRole('button', { name: 'Annuler la vente' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Annuler cette vente ?' }))
    const confirm = dialog.getByRole('button', { name: 'Annuler la vente' })
    expect(confirm).toBeDisabled()
    await user.type(dialog.getByLabelText('Motif'), 'Erreur de saisie')
    await user.click(confirm)
    expect(posts()).toEqual([{ url: '/api/tickets/7/cancel', body: { reason: 'Erreur de saisie' } }])
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: /Annuler|Rembourser/ })).not.toBeInTheDocument())
  })

  it('refunds what is left, and a retry keeps the same clientId', async () => {
    const { user, posts, router } = setup('/tickets/7', TICKET, [reply({ error: { code: 'x', message: 'Réseau coupé' } }, 500)])
    await user.click(await screen.findByRole('button', { name: 'Rembourser' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Rembourser' }))
    expect(dialog.queryByText('Huile 1 L')).not.toBeInTheDocument() // already refunded
    expect(await dialog.findByRole('option', { name: 'Espèces' })).toBeInTheDocument()
    expect(dialog.queryByRole('option', { name: /MonCash/ })).not.toBeInTheDocument()

    const quantity = dialog.getByRole('spinbutton')
    await user.type(quantity, '3')
    expect(dialog.getByRole('button', { name: 'Rembourser' })).toBeDisabled() // more than sold
    await user.clear(quantity)
    await user.click(dialog.getByRole('button', { name: 'Plus de Riz 5 lb' }))
    await user.click(dialog.getByRole('button', { name: /Rembourser 750,00/ }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('Réseau coupé')
    await user.click(dialog.getByRole('button', { name: /Rembourser 750,00/ }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: /Annuler|Rembourser/ })).not.toBeInTheDocument())
    const [first, second] = posts()
    expect(first).toMatchObject({ url: '/api/tickets/7/refund', body: { methodId: 1, items: [{ productId: 1, quantity: 1 }] } })
    expect(second).toEqual(first)
    expect(router.state.location.pathname).toBe('/tickets/8') // the receipt of the refund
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
