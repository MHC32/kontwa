import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { periodRange } from '../lib/period'
import { DashboardPage } from './DashboardPage'
import type { Summary, Totals } from './summary'

const totals = (over: Partial<Totals>): Totals => ({
  from: '2026-12-12',
  to: '2026-12-18',
  grossCents: 0,
  refundedCents: 0,
  netCents: 0,
  costCents: 0,
  profitCents: 0,
  uncostedCents: 0,
  saleCount: 0,
  refundCount: 0,
  cancelledCount: 0,
  averageSaleCents: 0,
  ...over,
})

const SUMMARY: Summary = {
  current: totals({ netCents: 1_100_000, profitCents: 250_000, uncostedCents: 100_000, saleCount: 10, averageSaleCents: 110_000 }),
  previous: totals({ netCents: 1_000_000, profitCents: 250_000, saleCount: 9, averageSaleCents: 111_111 }),
  payments: [{ methodId: 1, name: 'Espèces', kind: 'cash', amountCents: 900_000, count: 8 }],
  series: { granularity: 'day', points: [{ label: '2026-12-18', netCents: 1_100_000 }] },
  topProducts: [{ productId: 1, name: 'Riz 5 lb', quantity: 6, netCents: 450_000, photoId: 'abc' }],
  stockAlerts: [{ productId: 6, storeId: 1, storeName: 'Boutique Démo', name: 'Lait en poudre 400 g', stock: 15, lowStockAt: 20, photoId: null }],
}
const ME = {
  id: 2,
  fullName: 'Patronne Démo',
  role: 'owner',
  rights: EVERY_RIGHT,
  email: null,
  store: { id: 1, name: 'Boutique Démo', address: null, logoId: null },
  stores: [
    { id: 1, name: 'Boutique Démo', logoId: null },
    { id: 2, name: 'Jacmel', logoId: null },
  ],
}
const TICKET = {
  id: 9,
  code: 'A-0009',
  kind: 'sale',
  status: 'completed',
  totalCents: 62_500,
  refundedCents: 0,
  createdAt: '2026-12-18T20:36:00Z',
  employeeName: 'Vendeur Démo',
  day: '2026-12-18',
  methods: ['MonCash'],
  items: [{ name: 'Farine 2 lb', quantity: 2 }],
}
const spaces = (element: HTMLElement) => element.textContent!.replace(/\s/g, ' ')

function renderDashboard(summary = SUMMARY) {
  const fetchMock = vi.fn(async (url: string) => {
    const body =
      url === '/api/me'
        ? ME
        : url === '/api/employees'
          ? { employees: [{ id: 5, fullName: 'Jean', role: 'seller', status: 'active' }] }
          : url.startsWith('/api/store/tickets')
            ? { tickets: [TICKET], total: 14, counts: { sale: 14, refund: 0, cancelled: 0 }, netCents: 1_795_000, days: [] }
            : summary
    return new Response(JSON.stringify(body), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return fetchMock
}

describe('dashboard', () => {
  it('prints the figures of the period and how they moved', async () => {
    renderDashboard()
    const receipt = spaces(await screen.findByRole('complementary', { name: 'Résumé de la période' }))
    expect(receipt).toContain('11 000 HTG')
    expect(receipt).toContain('+10 % sur la période d’avant')
    // Margin on costed sales only: 2 500 / (11 000 - 1 000) = 25 %.
    expect(receipt).toContain('Marge25 %')
    expect(receipt).toContain('Sans compter 1 000,00 HTG d’articles sans prix d’achat')
    expect(receipt).toContain('Espèces9 000,00')
  })

  it('says what sells, what to order and what was sold last', async () => {
    renderDashboard()
    const block = async (name: string) => within((await screen.findByRole('heading', { name })).closest('section')!)
    expect((await block('Meilleures ventes')).getByRole('link', { name: 'Riz 5 lb' })).toHaveAttribute('href', '/articles/1')
    expect((await block('À commander')).getByText('reste 15')).toBeInTheDocument()
    expect(screen.getByText('1 article est à commander.')).toBeInTheDocument()
    expect(screen.getByText(/Hier, la boutique a fait 14 ventes, pour 17.950 HTG/)).toBeInTheDocument()
    const tickets = await block('Derniers tickets')
    expect(await tickets.findByRole('link', { name: /2 Farine 2 lb/ })).toHaveAttribute('href', '/tickets/9')
    expect(tickets.getByText('15:36')).toBeInTheDocument() // Haiti time, not UTC
  })

  it('stays readable without any sale', async () => {
    renderDashboard({ ...SUMMARY, current: totals({}), previous: totals({}), payments: [], topProducts: [], stockAlerts: [] })
    expect(await screen.findByText('Aucune vente sur la période.')).toBeInTheDocument()
    expect(screen.getByText(/Rien à commander/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
  })

  it('asks the API for the chosen period, in Haiti days', async () => {
    const fetchMock = renderDashboard()
    await screen.findByText('Ventes nettes')
    const week = periodRange('7d')
    expect(fetchMock).toHaveBeenCalledWith(`/api/reports/summary?from=${week.from}&to=${week.to}`, expect.anything())

    await userEvent.setup().click(screen.getByLabelText('30 jours'))
    const month = periodRange('30d')
    expect(fetchMock).toHaveBeenCalledWith(`/api/reports/summary?from=${month.from}&to=${month.to}`, expect.anything())
  })

  it('adds up every shop, and leaves out the tickets of a single one', async () => {
    const user = userEvent.setup()
    const fetchMock = renderDashboard()
    await user.selectOptions(await screen.findByLabelText('Magasin'), 'all')
    expect(await screen.findByText('Tous mes magasins', { selector: 'p' })).toBeInTheDocument()
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('store=all')
    expect(screen.queryByRole('heading', { name: 'Derniers tickets' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Hier, la boutique/)).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Vendeur'), 'Jean')
    await vi.waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('store=all&employeeId=5'))
  })
})
