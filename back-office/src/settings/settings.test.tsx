import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { roundCash } from '../lib/format'
import { SettingsPage } from './SettingsPage'

const METHODS = [
  { id: 1, name: 'Espèces', kind: 'cash', active: true, roundingStepCents: 500, roundingRule: 'nearest' },
  { id: 2, name: 'Carte', kind: 'card', active: true, roundingStepCents: null, roundingRule: 'nearest' },
]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function setup(change: () => Response = () => reply({})) {
  let footer = 'Mèsi'
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') {
      if (url === '/api/settings/receipt') footer = JSON.parse(String(init.body)).footer
      return change()
    }
    if (url === '/api/settings/receipt') return reply({ footer })
    if (url === '/api/store/payment-methods') return reply({ paymentMethods: METHODS })
    return reply({ id: 1, fullName: 'Moi', role: 'owner', email: null, store: { id: 1, name: 'Boutik' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SettingsPage />
    </QueryClientProvider>,
  )
  const changes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => ({ call: `${init?.method} ${url}`, body: JSON.parse(String(init?.body)) }))
  return { changes, user: userEvent.setup() }
}

it('rounds like the API', () => {
  expect([roundCash(123_750, 500, 'nearest'), roundCash(123_750, 1000, 'down'), roundCash(123_750, 1000, 'up')]).toEqual([124_000, 123_000, 124_000])
  expect([roundCash(123_749, 500, 'nearest'), roundCash(124_000, 500, 'up'), roundCash(123_750, null, 'up')]).toEqual([123_500, 124_000, 123_750])
})

it('changes the cash rounding with a live example, and never offers to switch cash off', async () => {
  const { user, changes } = setup()
  expect(await screen.findByText('Arrondi à 5 HTG, au plus proche')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Modifier Espèces' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument()
  await user.selectOptions(dialog.getByLabelText('Arrondir à'), '1000')
  await user.selectOptions(dialog.getByLabelText('Règle'), 'down')
  expect(dialog.getByText(/1.230,00/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([
    { call: 'PUT /api/store/payment-methods/1', body: { name: 'Espèces', active: true, roundingStepCents: 1000, roundingRule: 'down' } },
  ])
})

it('switches a method off', async () => {
  const { user, changes } = setup()
  await user.click(await screen.findByRole('button', { name: 'Modifier Carte' }))
  await user.click(screen.getByLabelText('Proposé à la caisse'))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Enregistrer' }))
  expect(changes()[0]?.body).toEqual({ name: 'Carte', active: false, roundingStepCents: null, roundingRule: 'nearest' })
})

it('keeps the window open when the name is taken', async () => {
  const { user, changes } = setup(() => reply({ error: { code: 'method_exists', message: 'Ce nom existe déjà' } }, 409))
  await user.click(await screen.findByRole('button', { name: 'Ajouter' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.type(dialog.getByLabelText('Nom'), 'Carte')
  await user.click(dialog.getByRole('button', { name: 'Ajouter' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('existe déjà')
  expect(changes()).toEqual([{ call: 'POST /api/store/payment-methods', body: { name: 'Carte', kind: 'other' } }])
})

it('saves the receipt message and says so', async () => {
  const { user, changes } = setup()
  const field = await screen.findByLabelText('Message en bas du reçu')
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await user.type(field, ' anpil !')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  expect(await screen.findByText('Message enregistré.')).toBeInTheDocument()
  expect(changes()).toEqual([{ call: 'PUT /api/settings/receipt', body: { footer: 'Mèsi anpil !' } }])
})
