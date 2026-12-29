import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { roundCash } from '../lib/format'
import { NO_TEXTS } from '../receipt/paper'
import { SettingsPage } from './SettingsPage'

const METHODS = [
  { id: 1, name: 'Espèces', kind: 'cash', active: true, roundingStepCents: 500, roundingRule: 'nearest' },
  { id: 2, name: 'Carte', kind: 'card', active: true, roundingStepCents: null, roundingRule: 'nearest' },
]
const TAXES = [{ id: 4, name: 'TCA', rate: 1000, included: true, byDefault: true, storeIds: [1], itemCount: 14 }]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function setup(change: () => Response = () => reply({}), role = 'owner') {
  let receipt = { ...NO_TEXTS, footer: 'Mèsi' }
  let store = { id: 1, name: 'Boutik', address: 'Jacmel', phone: null, logoId: null }
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') {
      if (url === '/api/settings/receipt') receipt = { ...receipt, ...JSON.parse(String(init.body)) }
      if (url === '/api/settings/store') store = { ...store, ...JSON.parse(String(init.body)) }
      return change()
    }
    if (url === '/api/settings/receipt') return reply(receipt)
    if (url === '/api/settings/cards') return reply({ design: 'soley', pinFromCents: 100_000, pinlessMaxCents: 200_000 })
    if (url === '/api/settings/card-rule')
      return reply({ rule: 'free', productId: null, productName: null, purchases: null, minCents: 0, amountCents: null })
    if (url === '/api/store/payment-methods') return reply({ paymentMethods: METHODS })
    if (url === '/api/store/discounts')
      return reply({ discounts: [{ id: 1, name: 'Bon client', kind: 'percent', value: 1250, restricted: true, storeIds: [1] }] })
    if (url === '/api/devices')
      return reply({
        devices: [{ id: 8, name: 'Comptoir', createdAt: '2026-12-01T12:00:00Z', lastSeenAt: null, blocked: false, installedBy: 'Moi' }],
      })
    if (url === '/api/taxes') return reply({ taxes: TAXES })
    if (url === '/api/settings/rights') return reply({ seller: ['cash'], manager: EVERY_RIGHT })
    if (url === '/api/settings/shifts') return reply({ required: false })
    if (url === '/api/settings/moncash') return reply({ connected: false })
    return reply({ id: 1, fullName: 'Moi', role, rights: EVERY_RIGHT, email: null, store, stores: [store] })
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
  await user.selectOptions(dialog.getByLabelText('Sens'), 'down')
  expect(dialog.getByText(/538,80 devient 530,00 HTG/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([
    { call: 'PUT /api/store/payment-methods/1', body: { name: 'Espèces', active: true, roundingStepCents: 1000, roundingRule: 'down' } },
  ])
})

it('switches a method off on the spot', async () => {
  const { user, changes } = setup()
  expect(await screen.findByText('Toujours ouvert')).toBeInTheDocument() // cash has no switch
  await user.click(screen.getByRole('switch', { name: 'Carte à la caisse' }))
  expect(changes()).toEqual([
    { call: 'PUT /api/store/payment-methods/2', body: { name: 'Carte', active: false, roundingStepCents: null, roundingRule: 'nearest' } },
  ])
})

it('previews the store on a receipt while typing, then saves it', async () => {
  const { user, changes } = setup()
  const receipt = await screen.findByRole('complementary', { name: 'Aperçu du reçu' })
  await vi.waitFor(() => expect(receipt).toHaveTextContent(/Total538,80TCA 10 %, compris48,98Arrondi\+1,20Espèces540,00/))
  const name = screen.getByLabelText('Nom du magasin')
  await user.clear(name)
  await user.type(name, 'Chez Rose')
  await user.type(screen.getByLabelText('Téléphone'), '37001234')
  expect(receipt).toHaveTextContent('Chez Rose')
  const store = within(screen.getByRole('region', { name: 'Mon magasin' }))
  await user.click(store.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([{ call: 'PUT /api/settings/store', body: { name: 'Chez Rose', address: 'Jacmel', phone: '37001234' } }])
  await vi.waitFor(() => expect(store.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()) // nothing left to save
})

it('keeps the window open when the name is taken', async () => {
  const { user, changes } = setup(() => reply({ error: { code: 'method_exists', message: 'Ce nom existe déjà' } }, 409))
  await user.click(await screen.findByRole('button', { name: 'Ajouter un moyen' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.type(dialog.getByLabelText('Nom'), 'Carte')
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('existe déjà')
  expect(changes()).toEqual([{ call: 'POST /api/store/payment-methods', body: { name: 'Carte', kind: 'other' } }])
})

it('saves the words of the receipt, in Creole', async () => {
  const { user, changes } = setup()
  const field = await screen.findByLabelText('Message en bas')
  const save = within(screen.getByRole('region', { name: 'Reçu' })).getByRole('button', { name: 'Enregistrer' })
  expect(save).toBeDisabled()
  await user.type(field, ' anpil !')
  await user.selectOptions(screen.getByLabelText('Langue du reçu'), 'ht')
  await user.type(screen.getByLabelText('NIF'), '000-123')
  const paper = screen.getByRole('complementary')
  expect(paper).toHaveTextContent('Mèsi anpil !')
  expect(paper).toHaveTextContent(/NIF 000-123.*Resi.*ladan l/)
  await user.click(save)
  expect(changes()).toEqual([
    { call: 'PUT /api/settings/receipt', body: { header: '', footer: 'Mèsi anpil !', language: 'ht', taxNumber: '000-123' } },
  ])
  await vi.waitFor(() => expect(save).toBeDisabled())
})

it('explains when the PIN of a card is asked, then saves the owner’s limits', async () => {
  const { user, changes } = setup()
  const from = await screen.findByLabelText(/PIN dès un achat/)
  expect(screen.getByText(/dépassent 2.000,00 HTG depuis le dernier PIN/)).toBeInTheDocument()
  await user.clear(from)
  await user.type(from, '0')
  await user.click(screen.getByRole('radio', { name: 'Madras' }))
  expect(screen.getByText('Le PIN est demandé à chaque paiement.')).toBeInTheDocument()
  await user.click(within(screen.getByRole('region', { name: 'Cartes des clients' })).getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([{ call: 'PUT /api/settings/cards', body: { design: 'madras', pinFromCents: 0, pinlessMaxCents: 200_000 } }])
})

it('lists the discounts in words, and saves 12,5 % without rounding it', async () => {
  const { user, changes } = setup()
  expect(await screen.findByText(/12,5 %, responsables seulement/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Ajouter une remise' }))
  const dialog = screen.getByRole('dialog', { name: 'Ajouter une remise' })
  await user.type(within(dialog).getByLabelText(/Nom/), 'Fidèle')
  await user.type(within(dialog).getByLabelText('Pour cent'), '100')
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await user.clear(within(dialog).getByLabelText('Pour cent'))
  await user.type(within(dialog).getByLabelText('Pour cent'), '7,5')
  await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([
    { call: 'POST /api/discounts', body: { name: 'Fidèle', kind: 'percent', value: 750, restricted: false, storeIds: [1] } },
  ])
})

it('blocks a lost till', async () => {
  const { user, changes } = setup()
  expect(await screen.findByText(/Jamais utilisée, installée par Moi/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Modifier Comptoir' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByLabelText('Bloquer cette caisse'))
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([{ call: 'PUT /api/devices/8', body: { name: 'Comptoir', blocked: true } }])
})

it('adds a tax, saying what the customer will pay', async () => {
  const { user, changes } = setup()
  expect(await screen.findByText(/Comprise dans le prix, sur 14 articles/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Ajouter une taxe' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Ajouter une taxe' }))
  await user.type(dialog.getByLabelText('Nom'), 'Service')
  await user.type(dialog.getByLabelText('Pour cent'), '5')
  expect(dialog.getByText(/le client paie 100,00 HTG, dont 4,76 HTG de taxe/)).toBeInTheDocument()
  await user.selectOptions(dialog.getByLabelText('Le prix affiché'), 'on')
  expect(dialog.getByText(/le client paie 105,00 HTG/)).toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  const body = {
    name: 'Service',
    rate: 500,
    included: false,
    byDefault: true,
    storeIds: [1],
    services: ['here', 'takeaway', 'delivery'],
    everyItem: true,
  }
  expect(changes()).toEqual([{ call: 'POST /api/taxes', body }])
})

it('lets sellers refund on their own, and never offers them the back-office', async () => {
  const { user, changes } = setup()
  const box = await screen.findByRole('checkbox', { name: 'Vendeurs : rembourser un client' })
  expect(box).not.toBeChecked()
  expect(screen.queryByRole('checkbox', { name: /^Vendeurs : changer les réglages/ })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Enregistrer les droits' })).toBeDisabled()
  await user.click(box)
  await user.click(screen.getByRole('button', { name: 'Enregistrer les droits' }))
  expect(changes()).toEqual([{ call: 'PUT /api/settings/rights', body: { seller: ['cash', 'refund'], manager: EVERY_RIGHT } }])
})

it('shows the MonCash account to the owner only', async () => {
  setup()
  expect(await screen.findByRole('heading', { name: 'Mon compte MonCash' })).toBeInTheDocument()
})

it('never shows the MonCash account to a manager', async () => {
  setup(undefined, 'manager')
  expect(await screen.findByRole('heading', { name: 'Moyens de paiement' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Mon compte MonCash' })).not.toBeInTheDocument()
})
