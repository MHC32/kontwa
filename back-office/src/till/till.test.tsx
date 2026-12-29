import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { saveSession, saveStore } from './device'
import { TillApp } from './TillApp'
import { EMPTY, lineKey, type Method, type Product, quickCash, takenOff, tiles, totals, withItem, withNote } from './till'

const item = (change: Partial<Product>): Product => ({
  id: 1,
  name: 'Riz 5 lb',
  categoryId: null,
  barcode: null,
  soldBy: 'unit',
  priceCents: 75_000,
  stock: 5,
  trackStock: true,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  color: null,
  description: null,
  modifierIds: [],
  taxes: [],
  ...change,
})
const RICE = item({})
const LOOSE = item({ id: 2, name: 'Riz en vrac', soldBy: 'weight', priceCents: 12_000 })
const SOAP = item({ id: 3, name: 'Savon', barcode: '2000000000015', priceCents: 5_000 })
const method = (id: number, name: string, kind: Method['kind']): Method => ({
  id,
  name,
  kind,
  roundingStepCents: kind === 'cash' ? 500 : null,
  roundingRule: 'nearest',
  asksPhone: kind === 'mobile',
})
const SOLD = {
  id: 9,
  code: 'KT9',
  createdAt: '2026-12-19T12:00:00Z',
  totalCents: 75_000,
  roundingCents: 0,
  changeCents: 25_000,
  discounts: [],
  note: null,
  customer: null,
  taxes: [],
  items: [],
  payments: [],
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
/** The search of the API over a few items. */
const shelf = (path: string, products: Product[]) => {
  const query = new URLSearchParams(path.split('?')[1])
  const search = query.get('search')
  return reply({
    products: products.filter(
      (p) => (!search || p.barcode === search || p.name.includes(search)) && (query.get('favorite') !== 'true' || p.favorite),
    ),
  })
}
const refusal = (status: number, code: string) => reply({ error: { code, message: `refus ${code}` } }, status)

type Sent = { path: string; body: Record<string, unknown>; auth: string | null }

function setup(answer: (path: string, body: Record<string, unknown>, auth: string | null) => Response | undefined = () => undefined) {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api', '')
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    const auth = new Headers(init?.headers).get('Authorization')
    if (init?.method === 'POST') sent.push({ path, body, auth })
    const special = answer(path, body, auth)
    if (special) return special
    if (path === '/auth/pin') return reply({ token: 'jeton', employee: { id: 5, fullName: 'Jean Démo', role: 'seller' } })
    if (path === '/tickets') return reply(SOLD, 201)
    if (path.startsWith('/products')) return shelf(path, [RICE, LOOSE, SOAP])
    if (path === '/categories') return reply({ categories: [] })
    if (path === '/payment-methods') {
      return reply({ paymentMethods: [method(1, 'Espèces', 'cash'), method(2, 'MonCash', 'mobile'), method(3, 'Carte du magasin', 'store_card')] })
    }
    if (path === '/discounts') {
      const d = { kind: 'percent', value: 1000 }
      return reply({
        discounts: [
          { ...d, id: 1, name: 'Bon client', restricted: false },
          { ...d, id: 2, name: 'Geste du patron', restricted: true },
        ],
      })
    }
    if (path === '/shifts/current') return reply({ required: false, shift: null })
    if (path.startsWith('/payment-intents/unused')) return reply({ intents: [] })
    return refusal(404, 'not_found')
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TillApp />
    </QueryClientProvider>,
  )
  const sales = () => sent.filter((s) => s.path === '/tickets')
  return { sent, sales, user: userEvent.setup() }
}

beforeEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  saveStore({ id: 4, name: 'Boutik', logoId: null, device: 'appareil' })
  saveSession({ token: 'jeton', seller: { id: 5, fullName: 'Jean Démo', role: 'seller' } })
})

it('prices a basket like the API', () => {
  const discount = { id: 1, name: 'x', kind: 'percent' as const, value: 1250, restricted: false }
  const lines = withItem(withItem([], RICE, 1, 75_000), LOOSE, 0.74, 12_000)
  expect(totals({ lines, discounts: [discount] })).toMatchObject({ added: [], gross: 83_880, off: 10_485, total: 73_395 })
  // Two discounts are each counted on the full price, then added up.
  const ten = { id: 2, name: 'y', kind: 'amount' as const, value: 1_000, restricted: false }
  expect(totals({ lines, discounts: [discount, ten] })).toMatchObject({ off: 11_485, offs: [{ cents: 10_485 }, { cents: 1_000 }], total: 72_395 })
  expect(withItem(withItem(lines, RICE, 1, 75_000), LOOSE, 0.1, 12_000).map((l) => l.quantity)).toEqual([2, 0.84])
  expect(quickCash(73_500)).toEqual([73_500, 75_000, 80_000, 100_000])
  expect(quickCash(100_000)).toEqual([100_000, 500_000])
})

it('opens with a PIN, for the shop of this device', async () => {
  saveSession(null)
  const { sent, user } = setup()
  for (const digit of '2222') await user.click(await screen.findByRole('button', { name: digit }))
  expect(await screen.findByText('Jean Démo')).toBeInTheDocument()
  expect(sent).toEqual([{ path: '/auth/pin', body: { device: 'appareil', pin: '2222' }, auth: null }])
})

it('is installed by a manager, whose account does not stay on the device', async () => {
  saveStore(null)
  saveSession(null)
  const { sent, user } = setup((path, _body, auth) => {
    if (path === '/auth/login') return reply({ token: 'compte' })
    if (path === '/me') return auth ? reply({ stores: [{ id: 4, name: 'Boutik', logoId: null }] }) : refusal(401, 'x')
    if (path === '/devices') return reply({ id: 1, token: 'nouvel-appareil' }, 201)
    return undefined
  })
  await user.type(await screen.findByLabelText('E-mail ou téléphone'), 'patron@kontwa.app')
  await user.type(screen.getByLabelText('Mot de passe'), 'secret')
  await user.click(screen.getByRole('button', { name: 'Continuer' }))
  await user.clear(await screen.findByLabelText(/Nom de cet appareil/))
  await user.type(screen.getByLabelText(/Nom de cet appareil/), 'Comptoir')
  await user.click(screen.getByRole('button', { name: /Boutik/ }))
  for (const digit of '2222') await user.click(await screen.findByRole('button', { name: digit }))
  await screen.findByText('Jean Démo')
  expect(sent.slice(1)).toEqual([
    { path: '/devices', body: { storeId: 4, name: 'Comptoir' }, auth: 'Bearer compte' },
    { path: '/auth/pin', body: { device: 'nouvel-appareil', pin: '2222' }, auth: null },
  ])
})

it('sells in cash and says first what to give back', async () => {
  const { sales, user } = setup()
  await user.click(await screen.findByRole('button', { name: /Riz 5 lb/ }))
  await user.click(await screen.findByRole('button', { name: /1 article/ }))
  expect(await screen.findByRole('option', { name: /Bon client/ })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: /Geste du patron.*avec un responsable/ })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.type(screen.getByLabelText(/Autre montant/), '1000')
  expect(screen.getByText(/^250,00/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Valider la vente' }))
  expect(await screen.findByRole('dialog', { name: /À rendre : 250,00/ })).toBeInTheDocument()
  expect(sales()).toEqual([
    {
      path: '/tickets',
      auth: 'Bearer jeton',
      body: {
        clientId: expect.any(String),
        discountIds: [],
        items: [{ productId: 1, quantity: 1 }],
        payments: [{ methodId: 1, tenderedCents: 100_000 }],
      },
    },
  ])
})

it('sends the same sale again after a lost answer, and another id for the next one', async () => {
  let lost = true
  const { sales, user } = setup((path) => {
    if (path !== '/tickets' || !lost) return undefined
    lost = false
    throw new TypeError('network')
  })
  const sellRice = async () => {
    await user.click(await screen.findByRole('button', { name: /Riz 5 lb/ }))
    await user.click(await screen.findByRole('button', { name: /1 article/ }))
    await user.click(screen.getByRole('button', { name: 'Encaisser' }))
    await user.click(await screen.findByRole('button', { name: 'Espèces' }))
    await user.click(screen.getByRole('button', { name: /^750,00/ }))
  }
  await sellRice()
  await user.click(await screen.findByRole('button', { name: 'Vente suivante' }))
  // The till sends the lost one again by itself, under the same id: the API knows whether it already has it.
  await waitFor(() => expect(sales()).toHaveLength(2))
  await sellRice()
  await screen.findByRole('button', { name: 'Vente suivante' })
  const ids = sales().map((s) => s.body.clientId)
  expect(ids).toHaveLength(3)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

const payRice = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await user.click(screen.getAllByRole('button', { name: /Encaisser|article/ })[0]!)
  const pay = screen.queryByRole('button', { name: 'Encaisser' })
  if (pay) await user.click(pay)
}

it('takes a bill in parts: two equal phone payments are two requests, and cash ends it', async () => {
  let asked = 0
  const { sent, sales, user } = setup((path, body) => {
    if (path === '/payment-intents') return reply({ id: ++asked, amountCents: body.amountCents, status: 'accepted' }, 201)
    if (/^\/payment-intents\/\d/.test(path)) return reply({ id: asked, amountCents: 20_000, status: 'accepted' })
    return undefined
  })
  await payRice(user)
  for (const left of [/550,00/, /350,00/]) {
    await user.click(await screen.findByRole('button', { name: 'MonCash' }))
    const amount = screen.getByLabelText(/Montant/)
    await user.clear(amount)
    await user.type(amount, '200')
    await user.type(screen.getByLabelText(/Numéro/), '37000000')
    await user.click(screen.getByRole('button', { name: /^Demander 200,00/ }))
    expect(await screen.findByText(left)).toBeInTheDocument()
  }
  const asks = sent.filter((s) => s.path === '/payment-intents')
  expect(new Set(asks.map((s) => s.body.clientId)).size).toBe(2)
  expect(screen.queryByRole('button', { name: 'Retirer MonCash' })).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.click(screen.getByRole('button', { name: /^350,00/ }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sales()[0]!.body.payments).toEqual([
    { methodId: 2, intentId: 1 },
    { methodId: 2, intentId: 2 },
    { methodId: 1, tenderedCents: 35_000 },
  ])
})

it('weighs what is sold by weight, and adds a scanned code at once', async () => {
  const { user } = setup()
  await user.click(await screen.findByRole('button', { name: /Riz en vrac/ }))
  await user.type(screen.getByLabelText(/Poids/), '0,740')
  await user.click(screen.getByRole('button', { name: /Ajouter 88,80/ }))
  await user.type(screen.getByRole('searchbox'), '2000000000015{Enter}')
  expect(await screen.findByRole('button', { name: /2 articles.*138,80/ })).toBeInTheDocument()
})

it('asks the customer’s phone, and records the sale only once the money is there', async () => {
  let paid = false
  const { sent, sales, user } = setup((path) => {
    if (path === '/payment-intents') return reply({ id: 31, amountCents: 75_000, status: 'pending' }, 201)
    if (path === '/payment-intents/31') return reply({ id: 31, amountCents: 75_000, status: paid ? 'accepted' : 'pending' })
    return undefined
  })
  await user.click(await screen.findByRole('button', { name: /Riz 5 lb/ }))
  await user.click(await screen.findByRole('button', { name: /1 article/ }))
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'MonCash' }))
  await user.type(screen.getByLabelText(/Numéro MonCash/), '3700 1234')
  await user.click(screen.getByRole('button', { name: /^Demander 750,00/ }))
  expect(await screen.findByText(/confirme sur son téléphone/)).toBeInTheDocument()
  expect(sent[0]).toMatchObject({ path: '/payment-intents', body: { methodId: 2, amountCents: 75_000, phone: '3700 1234' } })
  expect(sales()).toEqual([])
  paid = true
  await waitFor(() => expect(sales()).toHaveLength(1), { timeout: 5000 })
  expect(sales()[0]?.body.payments).toEqual([{ methodId: 2, intentId: 31 }])
})

it('goes back to the PIN when the day is over, without losing the basket', async () => {
  const { user } = setup()
  await user.click(await screen.findByRole('button', { name: /Riz 5 lb/ }))
  window.dispatchEvent(new Event('till-locked'))
  for (const digit of '2222') await user.click(await screen.findByRole('button', { name: digit }))
  expect(await screen.findByRole('button', { name: /1 article/ })).toBeInTheDocument()
})

it('asks the choices of an item, and keeps two different plates apart', async () => {
  const option = (id: number, name: string, priceCents = 0) => ({ id, name, priceCents })
  const modifiers = [
    { id: 1, name: 'Cuisson', required: true, multiple: false, itemCount: 1, options: [option(10, 'Saignant'), option(11, 'Bien cuit')] },
    { id: 2, name: 'Suppléments', required: false, multiple: true, itemCount: 1, options: [option(20, 'Fromage', 10_000)] },
  ]
  const plate = item({ id: 8, name: 'Griot', priceCents: 50_000, modifierIds: [1, 2] })
  const { sales, user } = setup((path) => {
    if (path === '/modifiers') return reply({ modifiers })
    return path.startsWith('/products') ? reply({ products: [plate] }) : undefined
  })
  await user.click(await screen.findByRole('button', { name: /Griot/ }))
  expect(screen.getByRole('button', { name: /^Ajouter/ })).toBeDisabled()
  await user.click(await screen.findByLabelText('Saignant'))
  await user.click(screen.getByLabelText('Bien cuit')) // changes the answer, does not add one
  expect(screen.getByLabelText('Saignant')).not.toBeChecked()
  await user.click(screen.getByLabelText(/Fromage/))
  await user.click(screen.getByRole('button', { name: /^Ajouter 600,00/ }))
  await user.click(await screen.findByRole('button', { name: /Griot/ }))
  await user.click(screen.getByLabelText('Saignant'))
  await user.click(screen.getByRole('button', { name: /^Ajouter 500,00/ }))
  await user.click(await screen.findByRole('button', { name: /2 articles.*1.100,00/ }))
  await user.click(screen.getByRole('button', { name: 'Plus de Griot (Saignant)' }))
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.click(screen.getByRole('button', { name: /^1.600,00/ }))
  await screen.findByRole('button', { name: 'Vente suivante' })
  expect(sales()[0]?.body.items).toEqual([
    { productId: 8, quantity: 1, optionIds: [11, 20] },
    { productId: 8, quantity: 2, optionIds: [10] },
  ])
})

it('shows the versions of an item as one tile', () => {
  const shirt = (id: number, size: string) => item({ id, name: `T-shirt (${size})`, familyId: 4, familyName: 'T-shirt', optionValues: [size] })
  expect(tiles([RICE, LOOSE, shirt(5, 'S'), shirt(6, 'M'), SOAP]).map((t) => t.map((p) => p.id))).toEqual([[1], [2], [5, 6], [3]])
})

it('adds the taxes like the API: after the discount, on the price without the tax already inside', () => {
  const inside = { id: 1, name: 'TCA', rate: 1000, included: true }
  const onTop = { id: 2, name: 'Service', rate: 500, included: false }
  const plate = item({ id: 8, priceCents: 11_000, taxes: [inside, onTop] })
  const basket = { lines: withItem([], plate, 2, 11_000), discounts: [] }
  expect(totals(basket)).toMatchObject({ added: [{ name: 'Service', cents: 1_000 }], total: 23_000 })
  const half = { id: 1, name: 'Moitié', kind: 'percent', value: 5_000, restricted: false } as const
  expect(totals({ ...basket, discounts: [half] })).toMatchObject({ off: 11_000, added: [{ cents: 500 }], total: 11_500 })
})

const SELLER = { id: 5, fullName: 'Jean Démo', role: 'seller', rights: ['cash'], store: { id: 4, name: 'Boutik' }, stores: [] }

it('asks a manager’s PIN for a reserved discount before the customer pays', async () => {
  const { sent, sales, user } = setup((path, body) => {
    if (path === '/me') return reply(SELLER)
    if (path === '/approvals') return body.pin === '1111' ? reply({ approvedByName: 'Rose' }) : refusal(422, 'invalid_pin')
    return undefined
  })
  await user.click(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await user.click(await screen.findByRole('button', { name: /1 article/ }))
  await user.selectOptions(
    await screen.findByLabelText(/Remise/),
    await screen.findByRole('option', { name: /Geste du patron.*avec un responsable/ }),
  )
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  const pin = await screen.findByLabelText(/PIN d’un responsable/)
  expect(screen.queryByRole('button', { name: 'Espèces' })).not.toBeInTheDocument()
  await user.type(pin, '9999')
  await user.click(screen.getByRole('button', { name: 'Autoriser' }))
  expect(await screen.findByText('refus invalid_pin')).toBeInTheDocument()
  await user.clear(pin)
  await user.type(pin, '1111')
  await user.click(screen.getByRole('button', { name: 'Autoriser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.type(screen.getByLabelText(/Autre montant/), '1000')
  await user.click(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sales()[0]?.body).toMatchObject({ discountIds: [2], approverPin: '1111' })
  expect(sent.filter((s) => s.path === '/approvals').map((s) => s.body)).toEqual([
    { right: 'discount', pin: '9999' },
    { right: 'discount', pin: '1111' },
  ])
})

it('clocks in under one’s own PIN', async () => {
  const at = '2026-12-19T12:00:00Z'
  const { sent, user } = setup((path) => {
    if (path === '/me') return reply(SELLER)
    if (path === '/timecards/mine') return reply({ open: null, todayMinutes: 200 })
    if (path === '/timecards/in') return reply({ open: { id: 1, inAt: at, storeName: 'Boutik' }, todayMinutes: 200 })
    return undefined
  })
  await user.click(await screen.findByRole('button', { name: 'Ma caisse' }))
  expect(await screen.findByText('3 h 20 aujourd’hui')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Pointer mon arrivée' }))
  expect(await screen.findByRole('button', { name: 'Pointer mon départ' })).toBeInTheDocument()
  expect(sent.map((s) => s.path)).toEqual(['/timecards/in'])
})

const NO_NETWORK = () => {
  throw new TypeError('Failed to fetch')
}

it('opens on the favorites of the shop, and a search from there looks through every item', async () => {
  const { user } = setup((path) => (path.startsWith('/products') ? shelf(path, [RICE, LOOSE, { ...SOAP, favorite: true }]) : undefined))
  expect(await screen.findByRole('radio', { name: 'Favoris' })).toBeChecked()
  expect(await screen.findByRole('button', { name: /Savon/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Riz 5 lb/ })).not.toBeInTheDocument()
  await user.type(screen.getByLabelText('Chercher un article'), 'Riz')
  expect(await screen.findByRole('button', { name: /Riz 5 lb/ })).toBeInTheDocument()
  await user.clear(screen.getByLabelText('Chercher un article'))
  await user.click(screen.getByRole('radio', { name: 'Tout' }))
  expect(await screen.findByRole('button', { name: /Riz 5 lb/ })).toBeInTheDocument()
})

it('shows no favorites tab in a shop without any', async () => {
  setup()
  expect(await screen.findByRole('button', { name: /Riz 5 lb/ })).toBeInTheDocument()
  expect(screen.queryByRole('radio', { name: 'Favoris' })).not.toBeInTheDocument()
})

it('finds the favorites in the copy of the shelf when the network is cut', async () => {
  setup((path) => {
    if (path.includes('favorite=true')) return NO_NETWORK()
    return path.startsWith('/products') ? shelf(path, [RICE, LOOSE, { ...SOAP, favorite: true }]) : undefined
  })
  expect(await screen.findByRole('radio', { name: 'Favoris' })).toBeChecked()
  expect(await screen.findByRole('button', { name: /Savon/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Riz 5 lb/ })).not.toBeInTheDocument()
})
async function sellSoap(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /Savon/ }))
  await user.click(await screen.findByRole('button', { name: /1 article/ }))
  await user.click(await screen.findByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.type(screen.getByLabelText(/Autre montant/), '50')
  await user.click(await screen.findByRole('button', { name: 'Valider la vente' }))
}

it('keeps a cash sale on the device when the network is cut, and sends the same one later', async () => {
  let cut = true
  const { sales, user } = setup((path) => (path === '/tickets' && cut ? NO_NETWORK() : undefined))
  await sellSoap(user)
  expect(await screen.findByText(/gardée sur cet appareil/)).toBeInTheDocument()
  const first = sales()[0]!.body
  await user.click(screen.getByRole('button', { name: 'Vente suivante' }))
  const notice = await screen.findByRole('button', { name: /1 vente sur cet appareil/ })

  cut = false
  window.dispatchEvent(new Event('online'))
  await waitFor(() => expect(notice).not.toBeInTheDocument())
  expect(sales().at(-1)!.body).toMatchObject({
    clientId: first.clientId,
    items: [{ productId: 3, quantity: 1, unitPriceCents: 5_000 }],
    offline: { employeeId: 5, totalCents: 5_000 },
  })
})

it('never drops a sale the API refuses: it stays listed, with the reason', async () => {
  let cut = true
  const { user } = setup((path) => {
    if (path !== '/tickets') return undefined
    return cut ? NO_NETWORK() : refusal(409, 'offline_total_changed')
  })
  await sellSoap(user)
  await user.click(await screen.findByRole('button', { name: 'Vente suivante' }))
  cut = false
  window.dispatchEvent(new Event('online'))
  await user.click(await screen.findByRole('button', { name: /1 vente à vérifier/ }))
  expect(screen.getByText(/refus offline_total_changed/)).toBeInTheDocument()
})

it('gives the basket back as it was put aside, and pays that very version', async () => {
  const open = {
    id: 7,
    name: 'Table 4',
    note: 'Sans sel',
    version: 3,
    createdAt: '2026-12-19T12:00:00Z',
    employeeName: 'Rose',
    lineCount: 1,
    grossCents: 10_000,
  }
  const { sales, user } = setup((path) => {
    if (path === '/open-tickets') return reply({ openTickets: [open] })
    if (path === '/open-tickets/7') {
      return reply({
        ...open,
        discountIds: [1],
        customer: null,
        goneItems: [],
        lines: [{ item: SOAP, quantity: 2, unitPriceCents: null, options: [] }],
      })
    }
    return undefined
  })
  await user.click(await screen.findByRole('button', { name: /Tickets en attente/ }))
  await user.click(await screen.findByRole('button', { name: /Table 4.*article/ }))
  expect(await screen.findByLabelText('Commentaire')).toHaveValue('Sans sel')
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.type(screen.getByLabelText(/Autre montant/), '100')
  await user.click(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sales()[0]!.body).toMatchObject({
    openTicket: { id: 7, version: 3 },
    discountIds: [1],
    note: 'Sans sel',
    items: [{ productId: 3, quantity: 2 }],
  })
})

it('keeps a dish with its own note apart, and puts two equal lines together', () => {
  const plain = withItem([], RICE, 2, 75_000)
  const lines = withItem(plain, RICE, 1, 75_000, [], 'Sans sel')
  expect(lines.map((l) => [l.note, l.quantity])).toEqual([
    ['', 2],
    ['Sans sel', 1],
  ])
  expect(withNote(lines, lines[1]!, '').map((l) => l.quantity)).toEqual([3])
})

it('sees what was taken off an order already sent', () => {
  const lines = withItem([], RICE, 2, 75_000)
  const open = { id: 1, version: 1, name: 'Table 1', tableId: 1, saved: lines.map((l) => ({ key: lineKey(l), quantity: l.quantity })) }
  expect(takenOff({ ...EMPTY, lines, open })).toBe(false)
  expect(takenOff({ ...EMPTY, lines: withItem(lines, SOAP, 1, 5_000), open })).toBe(false)
  expect(takenOff({ ...EMPTY, lines: withItem([], RICE, 1, 75_000), open })).toBe(true)
})

it('counts a tax only on the orders that pay it', () => {
  const plate = item({ priceCents: 10_000, taxes: [{ id: 1, name: 'Service', rate: 1_000, included: false, services: ['here'] }] })
  const basket = { lines: withItem([], plate, 1, 10_000), discounts: [] }
  expect(totals({ ...basket, service: 'here' }).total).toBe(11_000)
  expect(totals({ ...basket, service: 'takeaway' }).total).toBe(10_000)
  expect(totals(basket).total).toBe(11_000)
})

const NADIA = { id: 7, number: 12, fullName: 'Nadia Essai', phone: null, cardId: null, points: 800 }
const atCounter = (path: string, body: Record<string, unknown>) => {
  if (path === '/me') return reply(SELLER)
  if (path.startsWith('/customers/search')) return reply({ customers: [NADIA] })
  if (path === '/payment-methods') return reply({ paymentMethods: [method(1, 'Espèces', 'cash'), method(6, 'Points', 'points')] })
  if (path === '/approvals') return body.pin === '1111' ? reply({ approvedByName: 'Rose' }) : refusal(403, 'approver_forbidden')
  if (path === '/customers/7/phone-link') return reply({ code: 'ABCD2345', expiresAt: '2026-12-22T12:15:00Z' }, 201)
  return undefined
}
const chooseNadia = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /^Riz 5 lb/ }))
  await user.click(await screen.findByRole('button', { name: /1 article/ }))
  await user.click(screen.getByRole('button', { name: 'Ajouter le client' }))
  await user.type(screen.getByLabelText('Chercher un client'), 'Nadia')
  await user.click(await screen.findByRole('button', { name: /Nadia Essai/ }))
}

it('spends points of a customer found by name only with their card or a manager’s PIN', async () => {
  const { sent, sales, user } = setup(atCounter)
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  expect(screen.getByText(/Pour payer avec ses points, Nadia Essai passe sa carte/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Utiliser ces points' })).not.toBeInTheDocument()
  await user.type(screen.getByLabelText(/PIN d’un responsable/), '1111')
  await user.click(screen.getByRole('button', { name: 'Autoriser' }))
  await user.click(await screen.findByRole('button', { name: 'Utiliser ces points' }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sales()[0]?.body).toMatchObject({ customerId: 7, approverPin: '1111', payments: [{ methodId: 6, points: 750 }] })
  expect(sent.find((s) => s.path === '/approvals')?.body).toEqual({ right: 'customers', pin: '1111' })
})

it('links the phone of a customer at the counter, the owner away', async () => {
  const { sent, user } = setup(atCounter)
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Lier son téléphone' }))
  await user.type(await screen.findByLabelText(/PIN d’un responsable/), '1111')
  await user.click(screen.getByRole('button', { name: 'Autoriser' }))
  expect(await screen.findByText('ABCD 2345')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument()
  expect(sent.find((s) => s.path === '/customers/7/phone-link')?.body).toEqual({ approverPin: '1111' })
})

it('sends the customer’s card only with their points, never with cash', async () => {
  // As if found by her card: the basket holds its code.
  const { sales, user } = setup((path, body) =>
    path.startsWith('/customers/search') ? reply({ customers: [{ ...NADIA, token: 'code-de-la-carte' }] }) : atCounter(path, body),
  )
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: 'Espèces' }))
  await user.type(screen.getByLabelText(/Autre montant/), '1000')
  await user.click(screen.getByRole('button', { name: 'Valider la vente' }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sales()[0]?.body).not.toHaveProperty('customerToken')
  expect(sales()[0]?.body).not.toHaveProperty('approverPin')
})

/** The tablet's camera, held over the customer's screen « Payer ». */
const cameraSees = (code: string) => {
  vi.stubGlobal(
    'BarcodeDetector',
    class {
      detect = async () => [{ rawValue: code }]
    },
  )
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [] }) } })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
}
const PAY_CODE = 'KW1.3.1.abcdefghijklmnopqrstuv'

it('spends the points of a customer whose phone the camera reads, without a manager', async () => {
  cameraSees(PAY_CODE)
  const { sent, sales, user } = setup((path, body) =>
    path === '/phone-taps'
      ? reply({ customerId: 7, holderName: 'Nadia Essai', customerPoints: 800, id: null, token: 'jeton-du-tel' })
      : atCounter(path, body),
  )
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  await user.click(screen.getByRole('button', { name: 'Scanner son téléphone' }))
  await user.click(await screen.findByRole('button', { name: 'Utiliser ces points' }))
  await waitFor(() => expect(sales()).toHaveLength(1))
  expect(sent.find((s) => s.path === '/phone-taps')?.body).toEqual({ code: PAY_CODE })
  expect(sales()[0]?.body).toMatchObject({ customerId: 7, customerToken: 'jeton-du-tel', payments: [{ methodId: 6, points: 750 }] })
  expect(sales()[0]?.body).not.toHaveProperty('approverPin')
})

it('says why a phone’s code is refused, and lets the seller try again', async () => {
  cameraSees(PAY_CODE)
  const { sales, user } = setup((path, body) => (path === '/phone-taps' ? refusal(409, 'phone_code_used') : atCounter(path, body)))
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  await user.click(screen.getByRole('button', { name: 'Scanner son téléphone' }))
  expect(await screen.findByText('refus phone_code_used')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Scanner son téléphone' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Utiliser ces points' })).not.toBeInTheDocument()
  expect(sales()).toHaveLength(0)
})

it('refuses the phone of another customer', async () => {
  cameraSees(PAY_CODE)
  const { user } = setup((path, body) =>
    path === '/phone-taps' ? reply({ customerId: 8, holderName: 'Paul', customerPoints: 50, id: null, token: 'autre' }) : atCounter(path, body),
  )
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  await user.click(screen.getByRole('button', { name: 'Scanner son téléphone' }))
  expect(await screen.findByText('Ce téléphone n’est pas celui de Nadia Essai.')).toBeInTheDocument()
})

it('closes only the camera when Back closes it, and keeps the payment open', async () => {
  cameraSees('2000000000015') // an article, not a phone: the camera stays open
  const { user } = setup(atCounter)
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  await user.click(screen.getByRole('button', { name: 'Scanner son téléphone' }))
  expect(await screen.findByText(/Ce n’est pas un code Kontwa/)).toBeInTheDocument()
  fireEvent(screen.getByRole('dialog', { name: 'Scanner son téléphone' }), new Event('close'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scanner son téléphone' })).not.toBeInTheDocument())
  expect(screen.getByRole('dialog', { name: 'Points' })).toBeInTheDocument()
})

it('asks again for the phone when the API no longer finds its code', async () => {
  cameraSees(PAY_CODE)
  const { user } = setup((path, body) =>
    path === '/phone-taps'
      ? reply({ customerId: 7, holderName: 'Nadia Essai', customerPoints: 800, id: null, token: 'jeton-du-tel' })
      : path === '/tickets'
        ? refusal(404, 'buyer_not_present')
        : atCounter(path, body),
  )
  await chooseNadia(user)
  await user.click(screen.getByRole('button', { name: 'Encaisser' }))
  await user.click(await screen.findByRole('button', { name: /^Points/ }))
  await user.click(screen.getByRole('button', { name: 'Scanner son téléphone' }))
  await user.click(await screen.findByRole('button', { name: 'Utiliser ces points' }))
  expect(await screen.findByText('refus buyer_not_present')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Scanner son téléphone' })).toBeInTheDocument()
})
