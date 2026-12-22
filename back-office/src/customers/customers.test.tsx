import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { routes } from '../routes'
import { missing, type Progress } from './customers'

const SHOP = { id: 1, name: 'Boutik', address: null, logoId: null }
const ROW = {
  id: 3,
  number: 12,
  fullName: 'Nadia Essai',
  phone: '+50937001234',
  points: 30,
  cardId: null,
  cardEarned: true,
  saleCount: 4,
  spentCents: 300_000,
  lastSaleAt: '2026-12-19T12:00:00Z',
}
const TICKET = { kind: 'sale', status: 'completed', totalCents: 75_000, createdAt: ROW.lastSaleAt }
const DETAIL = {
  ...ROW,
  note: null,
  email: null,
  address: 'Delmas 33',
  pointMovements: [{ id: 5, kind: 'earned', points: 30, balance: 30, reason: null, createdAt: ROW.lastSaleAt, employeeName: 'Jean', ticketId: 8 }],
  createdAt: ROW.lastSaleAt,
  phoneLinkedAt: null,
  card: null,
  tickets: [
    { ...TICKET, id: 8, code: 'ICI', storeId: 1, storeName: 'Boutik' },
    { ...TICKET, id: 9, code: 'LA-BAS', storeId: 2, storeName: 'Deuxième' },
  ],
  progress: { rule: 'purchases', earned: false, done: 4, target: 10, productName: null },
}
const reply = (body: unknown) => new Response(JSON.stringify(body))

function setup(path: string) {
  const sent: Array<{ call: string; body: unknown }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') {
      sent.push({ call: `${init.method} ${url}`, body: init.body && JSON.parse(String(init.body)) })
      if (url.endsWith('/phone-link')) return reply({ code: 'ABCD2345', expiresAt: '2026-12-21T19:15:00Z' })
      return reply({ id: 3 })
    }
    if (url === '/api/me') return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: SHOP, stores: [SHOP] })
    if (url.startsWith('/api/customers?')) return reply({ customers: [ROW], total: 1, counts: { all: 1, with: 0, without: 1, waiting: 1 } })
    if (url === '/api/customers/3') return reply(DETAIL)
    return reply({ design: 'soley', rule: 'purchases', pinFromCents: 0, pinlessMaxCents: 0 })
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  )
  return { sent, user: userEvent.setup() }
}

it('says who has a card to receive, and adds a customer', async () => {
  const { sent, user } = setup('/clients')
  expect(await screen.findByText(/1 client a gagné une carte/)).toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Nouveau client' }))
  await user.type(screen.getByLabelText('Nom'), 'Nadia Essai')
  await user.type(screen.getByLabelText(/Téléphone/), '3700 1234')
  await user.click(screen.getByRole('button', { name: 'Ajouter' }))
  expect(sent).toEqual([{ call: 'POST /api/customers', body: { fullName: 'Nadia Essai', phone: '3700 1234', email: '', address: '', note: '' } }])
  expect(await screen.findByRole('dialog', { name: 'Nadia Essai' })).toBeInTheDocument()
})

it('shows how far the card is, and offers one only with a reason', async () => {
  const { sent, user } = setup('/clients/3')
  expect(await screen.findByText('Encore 6 achats avant la carte.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'ICI' })).toHaveAttribute('href', '/tickets/8')
  expect(screen.queryByRole('link', { name: 'LA-BAS' })).not.toBeInTheDocument() // another shop's ticket
  await user.click(screen.getByRole('button', { name: 'Offrir une carte quand même' }))
  await user.type(screen.getByLabelText(/PIN de la carte/), '4321')
  await user.click(screen.getByRole('button', { name: 'Créer la carte' }))
  expect(sent).toEqual([])
  await user.type(screen.getByLabelText(/Pourquoi offrir/), 'Fidèle')
  await user.click(screen.getByRole('button', { name: 'Créer la carte' }))
  expect(sent).toEqual([{ call: 'POST /api/store-cards', body: { customerId: 3, pin: '4321', offeredReason: 'Fidèle' } }])
})

it('takes points away only with a reason', async () => {
  const { sent, user } = setup('/clients/3')
  await user.click(await screen.findByRole('button', { name: 'Ajouter ou retirer' }))
  await user.click(screen.getByText('Retirer'))
  await user.type(screen.getByLabelText('Nombre de points'), '12')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  expect(sent).toEqual([])
  await user.type(screen.getByLabelText(/Pourquoi/), 'Erreur de caisse')
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  expect(sent).toEqual([{ call: 'POST /api/customers/3/points', body: { points: -12, reason: 'Erreur de caisse' } }])
})

it('gives a code to link the phone of a customer, to scan or to type', async () => {
  const { sent, user } = setup('/clients/3')
  await user.click(await screen.findByRole('button', { name: 'Lier un téléphone' }))
  expect(await screen.findByText('ABCD 2345')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument()
  expect(screen.getByText(/Sans appareil photo : localhost(:\d+)?\/client/)).toBeInTheDocument() // the web space, so an iPhone can open it too
  expect(sent).toEqual([{ call: 'POST /api/customers/3/phone-link', body: undefined }])
})

it('counts what is missing in the words of each rule', () => {
  const at = (change: Partial<Progress>) => missing({ rule: 'amount', earned: false, done: 0, target: null, productName: null, ...change })
  expect(at({ done: 75_000, target: 150_000 })).toMatch(/Encore 750,00.HTG d’achats/)
  expect(at({ rule: 'purchases', done: 9, target: 10 })).toBe('Encore 1 achat avant la carte.')
  expect(at({ rule: 'sold', productName: 'Carte' })).toBe('La carte s’achète à la caisse : Carte.')
})
