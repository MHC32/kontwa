import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import type { Me } from '../auth/session'
import { CounterBar } from './CounterBar'
import { NAV } from './nav'

const ME: Me = {
  id: 2,
  email: null,
  fullName: 'Patronne Essai',
  role: 'owner',
  rights: EVERY_RIGHT,
  store: { id: 1, name: 'Boutik Essai', address: null, phone: null, logoId: null },
  stores: [],
}

it('reaches every screen from the phone bar or its drawer, and closes the drawer on the way', async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ design: 'madras', pinFromCents: 0, pinlessMaxCents: 0 })))
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/tickets']}>
        <CounterBar me={ME} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const inBar = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
  expect(screen.getByRole('link', { name: 'Tickets' })).toHaveAttribute('aria-current', 'page')
  await user.click(screen.getByRole('button', { name: 'Menu' }))
  const drawer = screen.getByRole('dialog', { name: 'Menu' })
  const inDrawer = within(drawer)
    .getAllByRole('link')
    .map((a) => a.getAttribute('href'))
  // A screen added to NAV must show up in one of the two.
  expect([...inBar, ...inDrawer].sort()).toEqual([...NAV.map(({ to }) => to), '/cartes/encaisser'].sort())
  await user.click(within(drawer).getByRole('link', { name: 'Employés' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
