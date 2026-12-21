import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Bell } from './Bell'

it('shows how many are new, lists them when opened, and marks them read', async () => {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = `${init.method ?? 'GET'} ${new URL(url, 'http://x').pathname.replace(/^\/api/, '')}`
    asked.push(path)
    if (path === 'GET /notifications/count') return new Response(JSON.stringify({ unread: 2 }))
    if (path === 'POST /notifications/seen') return new Response(null, { status: 204 })
    return new Response(
      JSON.stringify({
        notifications: [
          { id: 2, kind: 'low_stock', text: 'Riz 5 lb : plus que 3 en stock', createdAt: '2026-12-21T14:00:00Z', unread: true },
          { id: 1, kind: 'device', text: 'Nouvelle caisse installée : PC de Hantz', createdAt: '2026-12-21T13:00:00Z', unread: true },
        ],
      }),
    )
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Bell className="" />
    </QueryClientProvider>,
  )
  await user.click(await screen.findByRole('button', { name: 'Notifications, 2 nouvelles' }))
  expect(await screen.findByText('Riz 5 lb : plus que 3 en stock')).toBeInTheDocument()
  expect(screen.getByText('Nouvelle caisse installée : PC de Hantz')).toBeInTheDocument()
  expect(asked).toContain('POST /notifications/seen')
  expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument()
})
