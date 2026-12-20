import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { routes } from '../routes'

const SHOPS = [1, 2].map((id) => ({ id, name: `Boutik ${id}`, address: null, logoId: null }))
const row = { saleCount: 3, quantity: 4, soldBy: 'unit', photoId: null, costCents: 0, uncostedCents: 0 }
const ROWS = [
  { ...row, key: 1, name: 'Riz', netCents: 300_000, profitCents: 20_000 },
  { ...row, key: 2, name: 'Huile', netCents: 100_000, profitCents: 60_000 },
]
const reply = (body: unknown) => new Response(JSON.stringify(body))

function setup(path: string) {
  const asked: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/me') return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: SHOPS[0], stores: SHOPS })
    if (url === '/api/employees') return reply({ employees: [{ id: 5, fullName: 'Jean', role: 'seller', status: 'active' }] })
    asked.push(new URL(url, 'http://x').searchParams)
    return reply({
      total: { saleCount: 4, quantity: 8, netCents: 400_000, costCents: 300_000, profitCents: 80_000, uncostedCents: 20_000 },
      rows: ROWS,
    })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  )
  return { asked, user: userEvent.setup() }
}

it('asks again with each filter, and keeps the others', async () => {
  const { asked, user } = setup('/rapports')
  expect(await screen.findByText(/4 ventes pour 4.000 HTG/)).toBeInTheDocument()
  expect(screen.getByText(/Panier moyen : 1.000 HTG/)).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Magasin'), 'all')
  await user.selectOptions(screen.getByLabelText('Vendeur'), 'Jean')
  await user.click(screen.getByRole('radio', { name: 'Vendeurs' }))
  await vi.waitFor(() => expect(Object.fromEntries(asked.at(-1)!)).toMatchObject({ by: 'employee', store: 'all', employeeId: '5' }))
})

it('sorts by what is asked: the best seller is not what earns most', async () => {
  const { user } = setup('/rapports')
  const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent)
  await screen.findByRole('table')
  expect(names()).toEqual(['Riz', 'Huile'])
  await user.click(screen.getByRole('button', { name: 'Bénéfice' }))
  expect(names()).toEqual(['Huile', 'Riz'])
})

it('keeps some hours of the day, and shows taxes without any profit', async () => {
  const { asked, user } = setup('/rapports')
  await user.selectOptions(await screen.findByLabelText('Moment de la journée'), 'Soir, 18 h à 24 h')
  await vi.waitFor(() => expect(Object.fromEntries(asked.at(-1)!)).toMatchObject({ fromHour: '18', toHour: '24' }))
  await user.selectOptions(screen.getByLabelText('Moment de la journée'), 'Choisir les heures')
  await user.selectOptions(screen.getByLabelText('De'), '22')
  await user.selectOptions(screen.getByLabelText('À'), '2')
  await user.click(screen.getByRole('radio', { name: 'Taxes' }))
  await vi.waitFor(() => expect(Object.fromEntries(asked.at(-1)!)).toMatchObject({ by: 'tax', fromHour: '22', toHour: '2' }))
  expect(await screen.findByRole('columnheader', { name: 'Ventes hors taxe' })).toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Bénéfice' })).not.toBeInTheDocument()
})

it('does not read the rows of another cut while the next ones load', async () => {
  const { user } = setup('/rapports')
  expect(await screen.findByText('Riz')).toBeInTheDocument()
  let answer = (_: Response) => {}
  vi.stubGlobal('fetch', (url: string) =>
    url.includes('by=day')
      ? new Promise<Response>((resolve) => {
          answer = resolve
        })
      : reply({ total: {}, rows: [] }),
  )
  await user.click(screen.getByRole('radio', { name: 'Jours' }))
  expect(screen.queryByText('Riz')).not.toBeInTheDocument() // a product name is not a day
  answer(
    reply({
      total: { saleCount: 1, quantity: 1, netCents: 1, costCents: 0, profitCents: 1, uncostedCents: 0 },
      rows: [{ ...row, key: '2026-12-17', name: '2026-12-17', netCents: 1, profitCents: 1 }],
    }),
  )
  expect(await screen.findByText('Jeudi 17 décembre')).toBeInTheDocument()
})
