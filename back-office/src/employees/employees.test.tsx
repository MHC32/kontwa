import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import type { Role } from '../auth/session'
import { EmployeesPage } from './EmployeesPage'
import type { Employee } from './employees'

const ROSE: Employee = {
  id: 1,
  fullName: 'Rose Essai',
  role: 'seller',
  status: 'active',
  email: null,
  phone: '+50937000011',
  commissionRate: 2.5,
  hasPin: true,
  hasPassword: false,
  editable: true,
  storeIds: [1],
}
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

type Options = { me?: { id: number; role: Role }; employee?: Employee; change?: () => Response }

function setup(path: string, { me = { id: 2, role: 'owner' }, employee = ROSE, change = () => reply(null, 204) }: Options = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') return change()
    if (url === '/api/me') return reply({ ...me, rights: EVERY_RIGHT, fullName: 'Moi', email: null, store: { id: 1, name: 'Boutik' }, stores: [] })
    if (url === '/api/employees') return reply({ employees: [ROSE, { ...ROSE, id: 3, fullName: 'Ancien Essai', status: 'inactive', hasPin: false }] })
    if (url.startsWith('/api/reports/employees'))
      return reply({
        employees: [
          { employeeId: 1, saleCount: 12, netCents: 900_000 },
          { employeeId: 3, saleCount: 1, netCents: 100_000 },
        ],
      })
    return reply(employee)
  })
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter([{ path: '/employes/:id?', element: <EmployeesPage /> }], { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const changes = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => ({ call: `${init?.method} ${url}`, body: JSON.parse(String(init?.body)) }))
  return { changes, router, user: userEvent.setup() }
}

it('shows the badges of the active team with the week’s work, the others behind the tab', async () => {
  const { user } = setup('/employes')
  const badge = await screen.findByRole('link', { name: /Rose Essai/ })
  expect(badge).toHaveAttribute('href', '/employes/1')
  await vi.waitFor(() => expect(badge).toHaveTextContent(/Ventes12Encaissé9.000Commission225PIN défini/))
  expect(screen.getByText(/9.000 HTG, 90 %/)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Ancien Essai/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: /Désactivés 1/ }))
  expect(screen.getByRole('link', { name: /Ancien Essai/ })).toBeInTheDocument()
})

it('creates a manager only with a password', async () => {
  const { user, changes, router } = setup('/employes/nouveau', { change: () => reply({ id: 9 }, 201) })
  const create = await screen.findByRole('button', { name: 'Créer l’employé' })
  await user.type(screen.getByLabelText('Nom complet'), 'Max Essai')
  await user.type(screen.getByLabelText('Téléphone'), '3700-0012')
  await user.clear(screen.getByLabelText('Commission (%)'))
  await user.type(screen.getByLabelText('Commission (%)'), '1,5')
  await user.selectOptions(screen.getByLabelText('Rôle'), 'manager')
  await user.click(create)
  expect(changes()).toEqual([])
  await user.type(screen.getByLabelText('Mot de passe'), 'un-mot-de-passe')
  await user.type(screen.getByLabelText(/PIN de caisse/), '4321')
  await user.click(create)
  expect(changes()).toEqual([
    {
      call: 'POST /api/employees',
      body: {
        fullName: 'Max Essai',
        role: 'manager',
        email: null,
        phone: '3700-0012',
        commissionRate: 1.5,
        password: 'un-mot-de-passe',
        pin: '4321',
      },
    },
  ])
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/employes'))
})

it('checks phone numbers the way the API reads them', async () => {
  const { user } = setup('/employes/nouveau')
  const phone = await screen.findByLabelText<HTMLInputElement>('Téléphone')
  for (const [typed, valid] of [
    ['3700 00-11', true],
    ['(509) 3700 0011', true],
    ['+1 305 555 0100', true],
    ['3700', false],
    ['305 555 0100', false], // ten digits without a country
  ] as const) {
    await user.clear(phone)
    await user.type(phone, typed)
    expect([typed, phone.validity.valid]).toEqual([typed, valid])
  }
})

it('keeps the PIN window open when the PIN is taken', async () => {
  const { user, changes } = setup('/employes/1', { change: () => reply({ error: { code: 'pin_taken', message: 'Ce PIN est déjà utilisé' } }, 409) })
  await user.click(await screen.findByRole('button', { name: 'Changer le PIN' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Changer le PIN' }))
  const save = dialog.getByRole('button', { name: 'Enregistrer' })
  await user.type(dialog.getByLabelText(/Nouveau PIN/), '12')
  expect(save).toBeDisabled()
  await user.type(dialog.getByLabelText(/Nouveau PIN/), '34')
  await user.click(save)
  expect(await dialog.findByRole('alert')).toHaveTextContent('déjà utilisé')
  expect(changes()).toEqual([{ call: 'PUT /api/employees/1/pin', body: { pin: '1234' } }])
})

it('asks before deactivating', async () => {
  const { user, changes } = setup('/employes/1')
  await user.click(await screen.findByRole('button', { name: 'Désactiver' }))
  expect(changes()).toEqual([])
  await user.click(within(screen.getByRole('dialog', { name: /^Désactiver/ })).getByRole('button', { name: 'Désactiver' }))
  expect(changes()).toEqual([{ call: 'PUT /api/employees/1/active', body: { active: false } }])
})

it('a manager reads their own page, and changes only their PIN and password', async () => {
  const max: Employee = { ...ROSE, id: 5, fullName: 'Max Essai', role: 'manager', hasPassword: true, editable: false }
  const { user, changes } = setup('/employes/5', { me: { id: 5, role: 'manager' }, employee: max })
  expect(await screen.findByLabelText('Nom complet')).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Désactiver' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Changer le mot de passe' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Changer le mot de passe' }))
  await user.type(dialog.getByLabelText('Mot de passe actuel'), 'ancien-mot')
  await user.type(dialog.getByLabelText('Nouveau mot de passe'), 'nouveau-mot')
  await user.click(dialog.getByRole('button', { name: 'Enregistrer' }))
  expect(changes()).toEqual([{ call: 'PUT /api/employees/5/password', body: { password: 'nouveau-mot', currentPassword: 'ancien-mot' } }])
})
