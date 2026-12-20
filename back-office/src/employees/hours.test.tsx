import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { fromHaitiClock, haitiClock } from '../lib/period'
import { HoursPage } from './HoursPage'

const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })
const CARD = {
  id: 7,
  employeeId: 1,
  employeeName: 'Rose Essai',
  inAt: '2026-12-01T13:00:00Z',
  outAt: null,
  day: '2026-12-01',
  minutes: 9000,
  edits: [],
  editable: true,
}

it('reads a clock in Haiti, in winter, in summer and around the change', () => {
  for (const [clock, iso] of [
    ['2026-01-10T08:00', '2026-01-10T13:00:00.000Z'],
    ['2026-07-10T08:00', '2026-07-10T12:00:00.000Z'],
    ['2026-03-08T01:30', '2026-03-08T06:30:00.000Z'],
    ['2026-03-08T04:00', '2026-03-08T08:00:00.000Z'],
  ] as const) {
    expect(fromHaitiClock(clock).toISOString()).toBe(iso)
    expect(haitiClock(new Date(iso))).toBe(clock)
  }
})

it('points out a forgotten exit, and corrects it with a reason', async () => {
  const sent: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      sent.push([url, JSON.parse(String(init.body))])
      return reply(null, 204)
    }
    if (url === '/api/me') return reply({ id: 2, role: 'owner', rights: EVERY_RIGHT, fullName: 'Moi', stores: [] })
    if (url === '/api/employees') return reply({ employees: [] })
    return reply({ timecards: [CARD], people: [{ employeeId: 1, employeeName: 'Rose Essai', minutes: 9000, cards: 1, here: true }] })
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <HoursPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('Départ oublié ?')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Corriger les heures de Rose Essai' }))
  expect(screen.getByLabelText('Arrivée')).toHaveValue('2026-12-01T08:00')
  fireEvent.change(screen.getByLabelText(/^Départ/), { target: { value: '2026-12-01T16:30' } })
  expect(screen.getByText('8 h 30 de travail.')).toBeInTheDocument()
  await user.type(screen.getByLabelText(/Pourquoi/), 'Oubli')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await vi.waitFor(() =>
    expect(sent).toEqual([['/api/store/timecards/7', { inAt: '2026-12-01T13:00:00.000Z', outAt: '2026-12-01T21:30:00.000Z', reason: 'Oubli' }]]),
  )
})
