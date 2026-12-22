import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ClientApp } from './ClientApp'
import { payCode, shortCode, windowAt } from './pay-code'
import { savePhone } from './phone'

// Signed by Node's own crypto, as the API does; the same values are checked in mobile/test/pay-code.test.ts and api/test.
const EXPECTED: Array<[number, string]> = [
  [0, 'KW1.42.1.p_YWePLKpk76PIJZfKM3d1'],
  [1, 'KW1.42.1.fJcYFe3oOxIEHiBrBkRK7m'],
  [59000000, 'KW1.42.1.T27Fp3CB54GYKuggArBfHH'],
]

const SHOP = {
  customerId: 3,
  fullName: 'Nadège Pierre',
  points: 860,
  businessName: 'Boutik Solèy',
  logoId: null,
  design: 'soley',
  cardNumber: null,
  cardStatus: null,
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function setup(answers: Record<string, (init?: RequestInit) => Response>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => answers[url]?.(init) ?? reply({}, 404))
  vi.stubGlobal('fetch', fetchMock)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ClientApp />
    </QueryClientProvider>,
  )
  const sent = (url: string) => fetchMock.mock.calls.filter(([u]) => u === url).map(([, init]) => init as RequestInit)
  return { user: userEvent.setup(), sent }
}
const bearerOf = (init: RequestInit) => (init.headers as Record<string, string>).Authorization

beforeEach(() => {
  savePhone(null)
  localStorage.clear()
  history.replaceState(null, '', '/client/')
})

it('signs like the API and the Android app, without asking anything', () => {
  const phone = { phoneId: 42, secret: 'a-secret-only-for-this-test' }
  for (const [window, code] of EXPECTED) expect(payCode(phone, window, true)).toBe(code)
  expect(shortCode(EXPECTED[0]![1])).toMatch(/^\d{3} · \d{3}$/)
})

it('opens with the code of the QR link, keeps the phone, and takes the code out of the address', async () => {
  history.replaceState(null, '', '/client/?code=KWD7PX3M')
  const { user, sent } = setup({
    '/api/customer/link': () => reply({ phoneId: 9, token: 'phone-token', secret: 's', now: Date.now() }, 201),
    '/api/customer/me': () => reply({ shops: [SHOP], now: Date.now() }),
  })
  expect(screen.getByLabelText('Code du magasin')).toHaveValue('KWD7PX3M')
  await user.click(screen.getByRole('button', { name: 'Ouvrir mon espace' }))
  expect(await screen.findByRole('heading', { name: 'Bonjour, Nadège' })).toBeInTheDocument()
  expect(JSON.parse(sent('/api/customer/link')[0]!.body as string)).toEqual({ code: 'KWD7PX3M' })
  expect(bearerOf(sent('/api/customer/me')[0]!)).toBe('Bearer phone-token')
  expect(JSON.parse(localStorage.getItem('kontwa-phone')!)).toMatchObject({ phoneId: 9, token: 'phone-token' })
  expect(location.search).toBe('')
})

it('adds a shop to the same phone: its token goes with the new code', async () => {
  savePhone({ phoneId: 9, token: 'phone-token', secret: 's', lag: 0 })
  history.replaceState(null, '', '/client/?code=LANME234')
  const { user, sent } = setup({
    '/api/customer/link': () => reply({ phoneId: 9, token: null, secret: 's', now: Date.now() }, 201),
    '/api/customer/me': () => reply({ shops: [SHOP], now: Date.now() }),
  })
  await user.click(screen.getByRole('button', { name: 'Ajouter ce magasin' }))
  await screen.findByRole('heading', { name: 'Bonjour, Nadège' })
  expect(bearerOf(sent('/api/customer/link')[0]!)).toBe('Bearer phone-token')
  expect(JSON.parse(localStorage.getItem('kontwa-phone')!).token).toBe('phone-token') // null from the API keeps the old one
})

it('shows the code of the API’s time, not of a phone clock that is wrong', async () => {
  const late = 95_000 // this phone is more than three windows behind
  const phone = { phoneId: 42, secret: 'a-secret-only-for-this-test' }
  savePhone({ ...phone, token: 'phone-token', lag: 0 })
  const { user } = setup({ '/api/customer/me': () => reply({ shops: [SHOP], now: Date.now() + late }) })
  await screen.findByRole('heading', { name: 'Bonjour, Nadège' })
  await user.click(screen.getByRole('button', { name: 'Payer' }))
  const expected = shortCode(payCode(phone, windowAt(Date.now() + late), true)).replace(' · ', ' ')
  await waitFor(() => expect(screen.getByTestId('short-code')).toHaveTextContent(expected))
  expect(windowAt(Date.now() + late)).not.toBe(windowAt(Date.now()))
})

it('sends a cut-off phone back to the code screen', async () => {
  savePhone({ phoneId: 9, token: 'old', secret: 's', lag: 0 })
  setup({ '/api/customer/me': () => reply({ error: { code: 'phone_unknown', message: 'Ce téléphone n’est plus lié' } }, 401) })
  expect(await screen.findByRole('button', { name: 'Ouvrir mon espace' })).toBeInTheDocument()
  expect(localStorage.getItem('kontwa-phone')).toBeNull()
})
