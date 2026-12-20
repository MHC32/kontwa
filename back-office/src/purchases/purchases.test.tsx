import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { routes } from '../routes'
import { type Order, whatsappLink } from './purchases'

const HERE = { id: 1, name: 'Boutik Solèy', address: null, logoId: null }
const WATER = { productId: 9, name: 'Eau 1,5 L', soldBy: 'unit' as const, photoId: null }
const ORDER: Order = {
  id: 7,
  status: 'ordered',
  note: null,
  expectedOn: '2026-12-22',
  createdAt: '2026-12-19T15:00:00Z',
  orderedAt: '2026-12-19T15:00:00Z',
  closedAt: null,
  supplierId: 1,
  supplierName: 'Dépôt Lakay',
  supplierPhone: '+50937000101',
  createdBy: 'Rose',
  itemCount: 1,
  totalCents: 450_000,
  partlyReceived: false,
  items: [{ ...WATER, packs: 3, packSize: 12, packCostCents: 150_000, receivedPacks: 1 }],
  receipts: [],
}
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function setup(path: string, onChange: () => Response = () => reply({ id: 7 })) {
  const changes: Array<{ call: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api', '')
    if (init?.method && init.method !== 'GET') {
      changes.push({ call: `${init.method} ${path}`, body: init.body ? JSON.parse(String(init.body)) : {} })
      return onChange()
    }
    if (path === '/me') return reply({ id: 2, fullName: 'Rose', role: 'owner', rights: EVERY_RIGHT, email: null, store: HERE, stores: [HERE] })
    if (path === '/suppliers')
      return reply({
        suppliers: [{ id: 1, name: 'Dépôt Lakay', phone: null, note: null, archived: false, openCount: 1, boughtCents: 0, lastDeliveryAt: null }],
      })
    if (path === '/suppliers/1/items') return reply({ items: [{ ...WATER, stock: 2, packSize: 12, packCostCents: 150_000, suggestedPacks: 4 }] })
    if (path === '/purchase-orders') return reply({ orders: [ORDER] })
    if (path === '/purchase-orders/7') return reply(ORDER)
    if (path.startsWith('/store/products')) return reply({ products: [], total: 0, counts: {} })
    return reply({ error: { code: 'x', message: 'Pas utile ici' } }, 500)
  })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { changes, router, user: userEvent.setup() }
}

it('orders what is missing in one click, and says what a case makes on the shelf', async () => {
  const { user, changes, router } = setup('/fournisseurs/commandes/nouveau')
  await user.click(await screen.findByRole('button', { name: 'Ajouter ce qui manque (1)' }))
  expect(screen.getByText(/48 unités en rayon, à 125,00 HTG l’unité/)).toBeInTheDocument()
  await user.clear(screen.getByLabelText('Cartons de Eau 1,5 L'))
  await user.type(screen.getByLabelText('Cartons de Eau 1,5 L'), '2')
  await user.click(screen.getByRole('button', { name: /Enregistrer/ }))
  expect(changes[0]).toMatchObject({
    call: 'POST /purchase-orders',
    body: { supplierId: 1, items: [{ productId: 9, packs: 2, packSize: 12, packCostCents: 150_000 }] },
  })
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/fournisseurs/commandes/7'))
})

it('receives what came, at the price of the invoice; the same delivery sent again keeps its id', async () => {
  const { user, changes } = setup('/fournisseurs/commandes/7', () => reply({ error: { code: 'x', message: 'Réseau coupé' } }, 503))
  await user.click(await screen.findByRole('button', { name: 'Recevoir la marchandise' }))
  const sheet = within(screen.getByRole('dialog', { name: 'Recevoir la marchandise' }))
  const packs = sheet.getByLabelText('Cartons arrivés de Eau 1,5 L')
  expect(packs).toHaveValue('2') // three ordered, one already there
  await user.clear(sheet.getByLabelText('Prix du carton de Eau 1,5 L'))
  await user.type(sheet.getByLabelText('Prix du carton de Eau 1,5 L'), '1600')
  await user.click(sheet.getByRole('button', { name: /Mettre en rayon/ }))
  await sheet.findByText('Réseau coupé')
  await user.click(sheet.getByRole('button', { name: /Mettre en rayon/ }))
  await vi.waitFor(() => expect(changes).toHaveLength(2))
  expect(changes[0]!.body.items).toEqual([{ productId: 9, packs: 2, packCostCents: 160_000 }])
  expect(changes[1]!.body.clientId).toBe(changes[0]!.body.clientId)

  await user.click(sheet.getByRole('button', { name: 'Ajouter des frais' }))
  await user.type(sheet.getByLabelText('Montant de Transport'), '250')
  expect(sheet.getByText(/vous revient à 3.450,00.HTG/)).toBeInTheDocument()
  await user.clear(packs)
  await user.type(packs, '1')
  await user.click(sheet.getByRole('button', { name: /Mettre en rayon/ }))
  await vi.waitFor(() => expect(changes).toHaveLength(3))
  expect(changes[2]!.body.clientId).not.toBe(changes[0]!.body.clientId)
  expect(changes[2]!.body.costs).toEqual([{ label: 'Transport', amountCents: 25_000 }])
})

it('writes the order as a message for the supplier', () => {
  const url = new URL(whatsappLink(ORDER, 'Boutik Solèy'))
  expect(url.pathname).toBe('/50937000101')
  expect(url.searchParams.get('text')).toMatch(/^Bonjour, commande n° 7 pour Boutik Solèy :\n- Eau 1,5 L : 3 × 12\nTotal prévu : 4.500,00.HTG$/)
})

it('prints the order alone, on an office sheet', async () => {
  const print = vi.fn(() => expect(document.querySelector('.print-only')).toHaveTextContent(/Dépôt Lakay.*Eau 1,5 L/))
  vi.stubGlobal('print', print)
  const { user } = setup('/fournisseurs/commandes/7')
  await user.click(await screen.findByRole('button', { name: 'Imprimer' }))
  expect(print).toHaveBeenCalledOnce()
  expect(document.querySelector('.print-only')).toBeNull()
})
