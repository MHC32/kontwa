import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { CardsPage } from './CardsPage'
import type { CardSale, StoreCard } from './cards'
import { pocketCards, putInPocket } from './reader'

const CARD: StoreCard = {
  id: 7,
  customerId: 3,
  holderName: 'Nadia Essai',
  cardNumber: '950948217730',
  customerNumber: 12,
  customerPoints: 0,
  customerPhone: null,
  design: 'soley',
  balanceCents: 200_000,
  status: 'active',
  createdAt: '2026-12-19T12:00:00Z',
}
const TOP_UP = {
  id: 31,
  kind: 'top_up',
  amountCents: 200_000,
  balanceAfterCents: 200_000,
  createdAt: CARD.createdAt,
  employeeName: 'Rose',
  ticketId: null,
  ticketCode: null,
  reason: null,
  reversed: false,
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const refusal = (status: number, code: string, message: string) => reply({ error: { code, message } }, status)

function setup(path: string, change: (url: string, body: CardSale) => Response = () => reply({}), rule = 'free') {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return change(url, init.body ? JSON.parse(String(init.body)) : undefined)
    if (url === '/api/me')
      return reply({
        id: 1,
        fullName: 'Moi',
        role: 'owner',
        rights: EVERY_RIGHT,
        store: { id: 1, name: 'Boutik', address: null, logoId: null },
        stores: [],
      })
    if (url === '/api/settings/cards') return reply({ design: 'taptap', pinFromCents: 100_000, pinlessMaxCents: 200_000 })
    if (url === '/api/settings/card-rule') return reply({ rule, productId: null, productName: null, purchases: 5, minCents: 0, amountCents: null })
    if (url === '/api/store-cards') return reply({ cards: [CARD, { ...CARD, id: 8, holderName: 'Perdue', status: 'blocked' }], owedCents: 400_000 })
    if (url === '/api/store-cards/7')
      return reply({
        ...CARD,
        movements: [TOP_UP],
        events: [{ id: 1, kind: 'blocked', reason: 'Perdue', createdAt: CARD.createdAt, employeeName: 'Rose' }],
      })
    if (url === '/api/payment-methods') {
      return reply({
        paymentMethods: [
          { id: 1, name: 'Espèces', kind: 'cash' },
          { id: 3, name: 'MonCash', kind: 'mobile' },
          { id: 4, name: 'Carte du magasin', kind: 'store_card' },
        ],
      })
    }
    return reply({ products: [{ id: 2, name: 'Huile 1 L', priceCents: 45_000, soldBy: 'unit' }] })
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter([{ path: '/cartes/:id?', element: <CardsPage /> }], { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const changes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => ({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined }))
  return { changes, router, user: userEvent.setup() }
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  delete window.NDEFReader
})

it('shows the active cards and what the shop owes, the blocked ones behind the tab', async () => {
  const { user } = setup('/cartes')
  expect(await screen.findByRole('link', { name: /Nadia Essai/ })).toHaveAttribute('href', '/cartes/7')
  expect(screen.getByText(/4.000 HTG sur les cartes/)).toBeInTheDocument()
  expect(screen.getByText('9509 4821 7730')).toBeInTheDocument()
  expect(screen.getByText('Client nº 12')).toBeInTheDocument()
  expect(screen.queryByText('Perdue')).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: /Bloquées 1/ }))
  expect(screen.getByText('Perdue')).toBeInTheDocument()
})

it('creates a card, then writes its code on a simulated chip', async () => {
  const { user, changes } = setup('/cartes/nouvelle', () => reply({ ...CARD, balanceCents: 0, token: 'code-de-la-puce' }, 201))
  await user.type(await screen.findByLabelText('Nom du client'), 'Nadia Essai')
  await user.type(screen.getByLabelText(/PIN de la carte/), '4321')
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Taptap' })).toBeChecked()) // the store's own
  await user.click(screen.getByRole('radio', { name: 'Lanmè' }))
  await user.click(screen.getByRole('button', { name: 'Créer la carte' }))
  await user.click(await screen.findByRole('button', { name: 'Poser une carte vierge' }))
  expect(changes()).toEqual([{ url: '/api/store-cards', body: { holderName: 'Nadia Essai', pin: '4321', design: 'lanme' } }])
  expect(pocketCards()).toEqual([{ token: 'code-de-la-puce', label: 'Nadia Essai' }])
})

it('asks why, when the rule of the shop says the customer has not earned a card', async () => {
  const { user, changes } = setup('/cartes/nouvelle', () => reply({ ...CARD, token: 'x' }, 201), 'purchases')
  await user.type(await screen.findByLabelText('Nom du client'), 'Nadia Essai')
  await user.type(screen.getByLabelText(/Téléphone/), '3700 1234')
  await user.type(screen.getByLabelText(/PIN de la carte/), '4321')
  await user.type(await screen.findByLabelText(/Pourquoi offrir/), 'Ouverture')
  await user.click(screen.getByRole('button', { name: 'Créer la carte' }))
  await screen.findByRole('button', { name: 'Poser une carte vierge' })
  expect(changes()).toEqual([
    { url: '/api/store-cards', body: { holderName: 'Nadia Essai', phone: '3700 1234', pin: '4321', offeredReason: 'Ouverture' } },
  ])
})

it('tops up in cash, never with mobile money or another card', async () => {
  const { user, changes } = setup('/cartes/7', () => reply({ balanceCents: 250_000 }, 201))
  await user.click(await screen.findByRole('button', { name: 'Recharger' }))
  await screen.findByRole('option', { name: 'Espèces' })
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await user.type(screen.getByLabelText('Montant reçu (HTG)'), '500')
  await user.click(screen.getByRole('button', { name: /Ajouter/ }))
  expect(changes()).toMatchObject([{ url: '/api/store-cards/7/top-ups', body: { amountCents: 50_000, methodId: 1 } }])
})

it('cancels a wrong top-up with a reason, and shows who touched the card', async () => {
  const { user, changes } = setup('/cartes/7', () => reply({ balanceCents: 0 }))
  expect(await screen.findByText('Motif : Perdue')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Annuler cette recharge' }))
  const confirm = screen.getByRole('button', { name: 'Annuler la recharge' })
  expect(confirm).toBeDisabled()
  await user.type(screen.getByLabelText('Motif'), 'Montant mal tapé')
  await user.click(confirm)
  expect(changes()).toEqual([{ url: '/api/store-cards/7/top-ups/31/cancel', body: { reason: 'Montant mal tapé' } }])
})

it('pays with a tap, asks the PIN when the API wants it, and keeps the same sale id', async () => {
  putInPocket({ token: 'abc', label: 'Nadia Essai' })
  const { user, changes } = setup('/cartes/encaisser', (_url, body) => {
    const { pin } = body.payments[0]
    if (!pin) return refusal(422, 'card_pin_required', 'PIN requis')
    if (pin !== '4321') return refusal(401, 'card_pin_invalid', 'PIN de la carte incorrect')
    return reply({ id: 9, code: 'T-9', totalCents: 90_000, payments: [{ card: { id: 7, balanceCents: 110_000 } }] }, 201)
  })
  const tap = await screen.findByRole('button', { name: 'Nadia Essai' })
  expect(tap).toBeDisabled() // nothing to pay yet
  const more = await screen.findByRole('button', { name: 'Plus de Huile 1 L' })
  await user.click(more)
  await user.click(screen.getByRole('button', { name: 'Plus de Huile 1 L' }))
  await vi.waitFor(() => expect(tap).toBeEnabled())
  await user.click(tap)
  await user.type(await screen.findByLabelText('PIN de la carte'), '0000')
  await user.click(screen.getByRole('button', { name: /Payer/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('PIN de la carte incorrect')
  await user.type(screen.getByLabelText('PIN de la carte'), '4321')
  await user.click(screen.getByRole('button', { name: /Payer/ }))
  expect(await screen.findByText('Reste sur la carte')).toBeInTheDocument()
  const sales = changes().map((c) => c.body)
  expect(sales[2]).toMatchObject({
    items: [{ productId: 2, quantity: 2 }],
    payments: [{ methodId: 4, amountCents: 90_000, cardToken: 'abc', pin: '4321' }],
  })
  expect(new Set(sales.map((s) => s.clientId)).size).toBe(1)
})

/** Chrome's Web NFC, reduced to what the app uses. */
function fakeAntenna() {
  const taps = new EventTarget()
  const written: unknown[] = []
  window.NDEFReader = class extends EventTarget {
    async scan() {
      taps.addEventListener('tap', (event) => this.dispatchEvent(Object.assign(new Event('reading'), { message: (event as CustomEvent).detail })))
    }
    async write(message: unknown) {
      written.push(message)
    }
  }
  return { written, tap: (records: unknown[]) => taps.dispatchEvent(new CustomEvent('tap', { detail: { records } })) }
}

it('reads a real card through Web NFC and ignores other tags', async () => {
  const antenna = fakeAntenna()
  const { user, changes, router } = setup('/cartes/lire', () => reply(CARD))
  await user.click(await screen.findByRole('button', { name: 'Activer le lecteur' }))
  antenna.tap([{ recordType: 'url', data: new TextEncoder().encode('https://exemple.test') }])
  expect(await screen.findByRole('alert')).toHaveTextContent('n’est pas une carte Kontwa')
  antenna.tap([{ recordType: 'mime', mediaType: 'application/vnd.kontwa.card', data: new TextEncoder().encode('code-lu') }])
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/cartes/7'))
  expect(changes()).toEqual([{ url: '/api/store-cards/lookup', body: { token: 'code-lu' } }])
})

it('writes a real card, and offers to try again when it moved', async () => {
  const antenna = fakeAntenna()
  const write = vi.spyOn(window.NDEFReader!.prototype, 'write').mockRejectedValueOnce(new DOMException('', 'NetworkError'))
  const { user } = setup('/cartes/nouvelle', () => reply({ ...CARD, token: 'neuf' }, 201))
  await user.type(await screen.findByLabelText('Nom du client'), 'Nadia')
  await user.type(screen.getByLabelText(/PIN de la carte/), '4321')
  await user.click(screen.getByRole('button', { name: 'Créer la carte' }))
  await user.click(await screen.findByRole('button', { name: 'Écrire la carte' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('bougé trop vite')
  await user.click(screen.getByRole('button', { name: 'Réessayer' }))
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
  expect(antenna.written).toHaveLength(1)
})
