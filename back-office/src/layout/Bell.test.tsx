import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Bell } from './Bell'

vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => ({}) }))
vi.mock('firebase/messaging', () => ({ getMessaging: () => ({}), getToken: async () => 'browser-token' }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  localStorage.clear()
})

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

it('asks the browser only when someone wants the notifications there, and can stop them', async () => {
  const asked: Array<[string, unknown]> = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = `${init.method ?? 'GET'} ${new URL(url, 'http://x').pathname.replace(/^\/api/, '')}`
    if (path.includes('push-tokens')) {
      asked.push([path, JSON.parse(String(init.body))])
      return new Response(null, { status: 204 })
    }
    return new Response(JSON.stringify({ unread: 0, notifications: [] }))
  })
  // A browser that knows push, and a build with a Firebase project: neither jsdom nor the CI has one.
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'key')
  const requestPermission = vi.fn(async () => {
    Object.assign(Notification, { permission: 'granted' })
    return 'granted'
  })
  vi.stubGlobal('Notification', { permission: 'default', requestPermission })
  vi.stubGlobal('PushManager', class {})
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: async () => ({ active: {} }) } })

  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Bell className="" />
    </QueryClientProvider>,
  )
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(requestPermission).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: 'Activer sur cet appareil' }))
  await user.click(await screen.findByRole('button', { name: 'Ne plus les recevoir ici' }))
  expect(await screen.findByRole('button', { name: 'Activer sur cet appareil' })).toBeInTheDocument()
  expect(asked).toEqual([
    ['PUT /push-tokens', { token: 'browser-token' }],
    ['POST /push-tokens/forget', { token: 'browser-token' }],
  ])
})
