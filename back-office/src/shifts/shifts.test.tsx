import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { refundLineCents } from '../lib/format'
import { routes } from '../routes'

const SHOP = { id: 1, name: 'Boutik', address: null, logoId: null }
const OPEN = {
  id: 7,
  employeeId: 5,
  employeeName: 'Jean',
  openedAt: '2026-12-19T12:00:00Z',
  closedAt: null,
  floatCents: 100_000,
  expectedCents: 175_000,
  countedCents: null,
  gapCents: null,
  note: null,
  closedByName: null,
  saleCount: 1,
  cash: { salesCents: 75_000, refundsCents: 0, cancelledCents: 0, cardsCents: 0, paidInCents: 0, paidOutCents: 0 },
  payments: [{ name: 'Espèces', kind: 'cash', amountCents: 75_000 }],
  movements: [],
}
const reply = (body: unknown) => new Response(JSON.stringify(body))

function setup() {
  const sent: Array<{ url: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      sent.push({ url, body: JSON.parse(String(init.body)) })
      return reply({ ...OPEN, closedAt: '2026-12-19T20:00:00Z', countedCents: 170_000, gapCents: -5_000 })
    }
    if (url === '/api/me') return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: SHOP, stores: [SHOP] })
    if (url === '/api/employees') return reply({ employees: [] })
    if (url === '/api/shifts/current') return reply({ required: false, shift: null })
    if (url.startsWith('/api/store/shifts')) return reply({ shifts: [OPEN], total: 1 })
    return reply(OPEN)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/caisses/7'] })} />
    </QueryClientProvider>,
  )
  return { sent, user: userEvent.setup() }
}

it('counts a drawer, says what is missing before closing, and sends the count', async () => {
  const { sent, user } = setup()
  expect(await screen.findByText(/1 caisse ouverte, 1.750 HTG/)).toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'Compter et fermer' }))
  const dialog = screen.getByRole('dialog', { name: 'Fermer la caisse de Jean' })
  await user.type(within(dialog).getByLabelText(/Argent compté/), '1700')
  expect(within(dialog).getByText(/Il manque.*50,00/)).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Fermer la caisse' }))
  expect(sent).toEqual([{ url: '/api/shifts/7/close', body: { countedCents: 170_000, note: '' } }])
})

it('writes money leaving the drawer as a negative amount, with its reason', async () => {
  const { sent, user } = setup()
  await user.click(await screen.findByRole('button', { name: 'Argent sans vente' }))
  const dialog = screen.getByRole('dialog', { name: 'Argent sans vente' })
  const save = within(dialog).getByRole('button', { name: 'Enregistrer' })
  await user.type(within(dialog).getByLabelText(/Montant/), '200')
  expect(save).toBeDisabled()
  await user.type(within(dialog).getByLabelText('Pourquoi ?'), 'Transport')
  await user.click(save)
  expect(sent[0]!.body).toMatchObject({ amountCents: -20_000, reason: 'Transport' })
})

it('refunds what was paid: three thirds add up to the line', () => {
  let refundedCents = 0
  for (const refundable of [3, 2, 1]) refundedCents += refundLineCents({ lineTotalCents: 100, quantity: 3, refundable, refundedCents }, 1)
  expect(refundedCents).toBe(100)
})
