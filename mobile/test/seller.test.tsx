import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import Install from '../src/app/vendeur/installer'
import Pin from '../src/app/vendeur/pin'
import { SessionProvider } from '../src/lib/session'
import { fakeApi, keystore, push, replace } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const NADIA = { id: 7, fullName: 'Nadia Pierre', role: 'seller' }

const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
    <SessionProvider>{children}</SessionProvider>
  </QueryClientProvider>
)
const type = async (digits: string) => {
  for (const d of digits) await fireEvent.press(screen.getByRole('button', { name: d }))
}

beforeEach(() => {
  keystore.clear()
  replace.mockClear()
})

test('a manager installs the till once: the phone keeps the device token, not the account', async () => {
  const calls = fakeApi({
    'POST /auth/login': { body: { token: 'manager-token' } },
    'GET /me': { body: { stores: [{ id: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null }] } },
    'POST /devices': { status: 201, body: { id: 3, token: 'dev-token' } },
  })
  await render(<Install />, { wrapper: wrap })
  await fireEvent.changeText(await screen.findByLabelText('E-mail ou téléphone'), ' patron@kontwa.app ')
  await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'secret')
  await fireEvent.press(screen.getByRole('button', { name: 'Continuer' }))
  await fireEvent.press(await screen.findByRole('button', { name: /Boutik Solèy/ }))

  await act(async () => {})
  expect(calls.find((c) => c.path === '/auth/login')?.body).toEqual({ identifier: 'patron@kontwa.app', password: 'secret' })
  expect(calls.find((c) => c.path === '/devices')).toMatchObject({ token: 'manager-token', body: { storeId: 1, name: 'Téléphone' } })
  expect(JSON.parse(keystore.get('kontwa.till')!)).toEqual({ ...TILL, deviceName: 'Téléphone' })
  expect([...keystore.values()].join()).not.toContain('manager-token')
  expect(replace).toHaveBeenCalledWith('/vendeur/pin')
})

test('the fourth digit sends the PIN once; a wrong one is cleared and said', async () => {
  keystore.set('kontwa.till', JSON.stringify(TILL))
  const calls = fakeApi({
    'POST /auth/pin': ({ body }) =>
      (body as { pin: string }).pin === '2222'
        ? { body: { token: 'shift-token', employee: NADIA } }
        : { status: 401, body: { error: { code: 'invalid_pin', message: 'PIN incorrect' } } },
  })
  await render(<Pin />, { wrapper: wrap })
  await type('1111')
  expect(await screen.findByText('PIN incorrect')).toBeOnTheScreen()
  expect(screen.getByLabelText('0 chiffres sur 4')).toBeOnTheScreen()
  expect(calls).toHaveLength(1)
  expect(calls[0]!.body).toEqual({ device: 'dev-token', pin: '1111' })

  await type('2222')
  await act(async () => {})
  expect(replace).toHaveBeenCalledWith('/vendeur')
})

test('a phone removed in the back-office offers to install again, not to type more PINs', async () => {
  keystore.set('kontwa.till', JSON.stringify(TILL))
  fakeApi({
    'POST /auth/pin': {
      status: 403,
      body: { error: { code: 'device_unknown', message: 'Cette caisse n’est pas installée : un responsable doit se connecter' } },
    },
  })
  await render(<Pin />, { wrapper: wrap })
  await type('1234')
  await fireEvent.press(await screen.findByRole('button', { name: 'Installer la caisse à nouveau' }))
  await act(async () => {})
  expect(keystore.has('kontwa.till')).toBe(false)
  expect(replace).toHaveBeenCalledWith('/vendeur/installer')
})

test('Pointer, then a PIN: the arrival is noted and no sale opens', async () => {
  keystore.set('kontwa.till', JSON.stringify(TILL))
  const calls = fakeApi({
    'POST /auth/pin': { body: { token: 'shift-token', employee: NADIA } },
    'GET /timecards/mine': { body: { open: null, todayMinutes: 0 } },
    'POST /timecards/in': { body: { open: { inAt: '2026-12-21T13:00:00Z' }, todayMinutes: 0 } },
  })
  await render(<Pin />, { wrapper: wrap })
  await fireEvent.press(screen.getByRole('button', { name: 'Pointer' }))
  expect(screen.getByText('Tapez votre PIN pour pointer.')).toBeOnTheScreen()
  await type('2222')
  expect(await screen.findByText(/Arrivée notée/)).toBeOnTheScreen()
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /auth/pin', 'GET /timecards/mine', 'POST /timecards/in'])
  expect(calls[2]!.token).toBe('shift-token')
  expect(replace).not.toHaveBeenCalledWith('/vendeur')
})

test('a shop that asks for a drawer opens it right after the PIN', async () => {
  keystore.set('kontwa.till', JSON.stringify(TILL))
  push.mockClear()
  fakeApi({
    'POST /auth/pin': { body: { token: 'shift-token', employee: NADIA } },
    'GET /shifts/current': { body: { required: true, shift: null } },
  })
  await render(<Pin />, { wrapper: wrap })
  await type('2222')
  await act(async () => {})
  expect(replace).toHaveBeenCalledWith('/vendeur')
  expect(push).toHaveBeenCalledWith('/vendeur/ouvrir')
})
