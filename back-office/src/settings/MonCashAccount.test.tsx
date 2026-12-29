import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { MonCashAccount } from './MonCashAccount'

const reply = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status })
const CONNECTED = { connected: true, mode: 'sandbox', secretEnd: 'xyz', verifiedAt: '2026-12-30T04:14:00Z', connectedBy: 'Moi' }
const REFUSED = { error: { code: 'moncash_refused', message: 'MonCash a refusé ces clés. Vérifiez-les dans votre espace marchand.' } }

function setup(first: object, answer: () => Response = () => reply(CONNECTED)) {
  let state = first
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const res = answer()
      if (res.ok) state = CONNECTED
      return res
    }
    if (init?.method === 'DELETE') {
      state = { connected: false }
      return reply(null, 204)
    }
    return reply(state)
  })
  vi.stubGlobal('fetch', fetchMock)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MonCashAccount />
    </QueryClientProvider>,
  )
  const calls = () =>
    fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET').map(([url, init]) => [`${init?.method} ${url}`, init?.body])
  return { calls, user: userEvent.setup() }
}

it('checks the keys with MonCash, then names the secret by its end only', async () => {
  const { user, calls } = setup({ connected: false })
  await user.type(await screen.findByLabelText('Client ID'), ' 7f3c-id ')
  await user.type(screen.getByLabelText('Clé secrète'), 'secret-soley-xyz')
  await user.selectOptions(screen.getByLabelText('Mode'), 'live')
  await user.click(screen.getByRole('button', { name: 'Vérifier et enregistrer' }))
  expect(calls()).toEqual([['PUT /api/settings/moncash', JSON.stringify({ clientId: '7f3c-id', clientSecret: 'secret-soley-xyz', mode: 'live' })]])
  expect(await screen.findByText('Branché, mode essai')).toBeInTheDocument()
  expect(screen.getByText(/se termine par …xyz\. Vérifiée par MonCash le 29\/12\/2026 à 23:14\./)).toBeInTheDocument()
  expect(document.body.textContent).not.toContain('secret-soley')
  expect(screen.queryByLabelText('Clé secrète')).not.toBeInTheDocument()
})

it('says when MonCash refuses the keys, and keeps the form', async () => {
  const { user } = setup({ connected: false }, () => reply(REFUSED, 422))
  await user.type(await screen.findByLabelText('Client ID'), 'id')
  await user.type(screen.getByLabelText('Clé secrète'), 'faux')
  await user.click(screen.getByRole('button', { name: 'Vérifier et enregistrer' }))
  expect(await screen.findByText(REFUSED.error.message)).toBeInTheDocument()
  expect(screen.getByLabelText('Client ID')).toHaveValue('id')
})

it('changes the keys without cutting MonCash, and cuts it only once confirmed', async () => {
  const { user, calls } = setup(CONNECTED)
  await user.click(await screen.findByRole('button', { name: 'Changer les clés' }))
  expect(screen.getByLabelText('Clé secrète')).toHaveValue('')
  expect(calls()).toEqual([]) // the account in place still works
  await user.type(screen.getByLabelText('Client ID'), 'autre')
  await user.type(screen.getByLabelText('Clé secrète'), 'nouvelle-cle')
  await user.click(screen.getByRole('button', { name: 'Vérifier et enregistrer' }))
  await user.click(await screen.findByRole('button', { name: 'Couper MonCash' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Couper MonCash ?' }))
  expect(dialog.getByText(/Vos clés sont effacées/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Retour' }))
  expect(calls().map(([call]) => call)).toEqual(['PUT /api/settings/moncash'])
  await user.click(screen.getByRole('button', { name: 'Couper MonCash' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Couper' }))
  expect(await screen.findByLabelText('Client ID')).toBeInTheDocument()
  expect(calls().map(([call]) => call)).toEqual(['PUT /api/settings/moncash', 'DELETE /api/settings/moncash'])
})
