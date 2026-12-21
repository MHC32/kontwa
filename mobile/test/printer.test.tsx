import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import Receipt from '../src/app/vendeur/recu'
import { BasketProvider, useBasket } from '../src/lib/basket'
import { choosePrinter } from '../src/lib/printer'
import { SessionProvider, useSession } from '../src/lib/session'
import { fakeApi, hardware, keystore } from './fakes'

const TILL = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
const SALE = {
  id: 9,
  code: 'A-9',
  createdAt: '2026-12-21T19:32:00Z',
  totalCents: 95_000,
  changeCents: 5_000,
  items: [{ lineId: 1, name: 'Riz 5 lb', quantity: 1, lineTotalCents: 95_000 }],
  payments: [{ name: 'Espèces', amountCents: 95_000, tenderedCents: 100_000 }],
}
function Sold({ children }: { children: ReactNode }) {
  const { shift, start } = useSession()
  const { done, finish } = useBasket()
  useEffect(() => start({ token: 'shift-token', seller: { id: 7, fullName: 'Nadia Pierre', role: 'seller' } }), [start])
  useEffect(() => {
    if (!done) finish(SALE)
  }, [done, finish])
  return shift && done ? children : null
}
const show = () =>
  render(<Receipt />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } } })}>
        <SessionProvider>
          <BasketProvider>
            <Sold>{children}</Sold>
          </BasketProvider>
        </SessionProvider>
      </QueryClientProvider>
    ),
  })

test('a sale prints once by itself; a printer that is off is said, and the receipt can be asked again', async () => {
  keystore.set('kontwa.till', JSON.stringify(TILL))
  fakeApi({ 'GET /settings/receipt': { body: { header: '', footer: 'Mèsi anpil !' } } })
  await choosePrinter({ address: '00:00:00:00:00:01', name: 'PT-210' })
  hardware.print.mockRejectedValueOnce(Object.assign(new Error('native'), { code: 'PRINTER_UNREACHABLE' }))
  await show()
  expect(await screen.findByText(/ne répond pas/)).toBeOnTheScreen()
  expect(hardware.print).toHaveBeenCalledTimes(1)

  await fireEvent.press(screen.getByRole('button', { name: 'Réimprimer' }))
  expect(await screen.findByText('Reçu imprimé')).toBeOnTheScreen()
  await waitFor(() => expect(hardware.print).toHaveBeenCalledTimes(2))
  const [address, bytes] = hardware.print.mock.calls[1]!
  expect(address).toBe('00:00:00:00:00:01')
  expect(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).toContain('Riz 5 lb')
})
