import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { periodRange } from '../lib/period'
import { DashboardPage } from './DashboardPage'
import type { Summary, Totals } from './summary'

// ResponsiveContainer measures its parent; jsdom has no layout, so give it a size.
vi.mock('recharts', async (original) => {
  const recharts = await original<typeof import('recharts')>()
  return {
    ...recharts,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => <div style={{ width: 600, height: 300 }}>{children}</div>,
  }
})

const totals = (over: Partial<Totals>): Totals => ({
  from: '',
  to: '',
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
  topProducts: [{ productId: 1, name: 'Riz 5 lb', quantity: 6, netCents: 450_000 }],
  stockAlerts: [{ productId: 6, name: 'Lait en poudre 400 g', stock: 15, lowStockAt: 20 }],
}
const htg = (text: string) => text.replace(/\s/g, ' ')

function renderDashboard() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(SUMMARY), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DashboardPage />
    </QueryClientProvider>,
  )
  return fetchMock
}

describe('dashboard', () => {
  it('shows the figures of the period and how they moved', async () => {
    renderDashboard()
    expect(htg((await screen.findByText(/Ventes nettes/)).parentElement!.textContent!)).toContain('11 000,00 HTG')
    expect(screen.getByText('+10 % vs période précédente')).toBeInTheDocument()
    // Margin on costed sales only: 2 500 / (11 000 - 1 000) = 25 %.
    expect(screen.getByText('Bénéfice brut · marge 25 %')).toBeInTheDocument()
    expect(htg(screen.getByText(/articles sans prix d’achat/).textContent!)).toContain('Hors 1 000,00 HTG')
    expect(within(screen.getByRole('heading', { name: 'Meilleures ventes' }).parentElement!).getByText('Riz 5 lb')).toBeInTheDocument()
    expect(screen.getByText('15 / 20')).toBeInTheDocument()
  })

  it('asks the API for the chosen period, in Haiti days', async () => {
    const fetchMock = renderDashboard()
    await screen.findByText(/Ventes nettes/)
    const week = periodRange('7d')
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/reports/summary?from=${week.from}&to=${week.to}`, expect.anything())

    await userEvent.setup().click(screen.getByLabelText('30 jours'))
    const month = periodRange('30d')
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/reports/summary?from=${month.from}&to=${month.to}`, expect.anything())
  })
})
