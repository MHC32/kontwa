import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { rememberStore } from '../lib/known-store'
import { routes } from '../routes'

// These tests are about signing in: the real dashboard has its own.
vi.mock('../dashboard/DashboardPage', () => ({ DashboardPage: () => <h1>Tableau de bord</h1> }))

type Reply = { status: number; body?: unknown }
const json = ({ status, body }: Reply) => new Response(body === undefined ? null : JSON.stringify(body), { status })
const OWNER = {
  id: 2,
  fullName: 'Patronne Démo',
  role: 'owner',
  email: 'patron@kontwa.app',
  store: { id: 1, name: 'Boutique Démo', address: null, logoId: null },
  stores: [],
}

/** A fake API: /me answers 401 until the session is opened, as the real cookie flow does. */
function fakeApi(sessionReply: Reply) {
  let signedIn = false
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/session' && init?.method === 'POST') {
      if (sessionReply.status === 200) signedIn = true
      return json(sessionReply)
    }
    if (url === '/api/me')
      return signedIn
        ? json({ status: 200, body: OWNER })
        : json({ status: 401, body: { error: { code: 'unauthenticated', message: 'Connexion requise' } } })
    throw new Error(`unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

async function signIn(identifier: string, password: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('E-mail ou téléphone'), identifier)
  await user.type(screen.getByLabelText('Mot de passe'), password)
  await user.click(screen.getByRole('button', { name: 'Se connecter' }))
}

describe('login', () => {
  it('sends someone without a session to the login screen', async () => {
    fakeApi({ status: 200 })
    const router = renderAt('/tickets')
    expect(await screen.findByRole('heading', { name: 'Ouvrez la boutique' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/connexion')
  })

  it('opens the back-office after a successful login', async () => {
    const fetchMock = fakeApi({ status: 200, body: { employee: OWNER } })
    renderAt('/connexion')
    await signIn('patron@kontwa.app', 'kontwa-demo')
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeInTheDocument()
    expect(screen.getAllByText('Patronne Démo').length).toBeGreaterThan(0)
    // The password goes in the body of a POST, never in the URL.
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/session')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ identifier: 'patron@kontwa.app', password: 'kontwa-demo' })
  })

  it('greets with the store this device already opened', async () => {
    fakeApi({ status: 200 })
    rememberStore({ name: 'Boutik Solèy', address: null, logoId: 'abc' })
    renderAt('/connexion')
    expect(await screen.findByText(/Propulsé par Kontwa/)).toHaveTextContent('Propulsé par Kontwa')
    expect(document.querySelector('img[src="/api/images/abc"]')).toBeInTheDocument()
    localStorage.clear()
  })

  it('shows the API message when a seller is refused', async () => {
    fakeApi({
      status: 403,
      body: { error: { code: 'back_office_forbidden', message: 'Le back-office est réservé aux responsables : utilisez la caisse' } },
    })
    renderAt('/connexion')
    await signIn('demo@kontwa.app', 'kontwa-demo')
    expect(await screen.findByRole('alert')).toHaveTextContent('utilisez la caisse')
  })

  it('the demo button opens the demo store in one click', async () => {
    const fetchMock = fakeApi({ status: 200, body: { employee: OWNER } })
    renderAt('/connexion')
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Entrer dans la boutique de démonstration' }))
    expect(await screen.findByRole('heading', { name: 'Tableau de bord' })).toBeInTheDocument()
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/session')
    expect(JSON.parse(String(call?.[1]?.body)).identifier).toBe('patron@kontwa.app')
  })
})
