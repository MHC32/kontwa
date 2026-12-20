import { Navigate, useLocation } from 'react-router'
import { useMe } from './auth/session'
import { CardsPage } from './cards/CardsPage'
import { ItemsPage } from './catalog/ItemsPage'
import { CustomersPage } from './customers/CustomersPage'
import { DashboardPage } from './dashboard/DashboardPage'
import { EmployeesPage } from './employees/EmployeesPage'
import { HoursPage } from './employees/HoursPage'
import { AppShell } from './layout/AppShell'
import { detour } from './layout/nav'
import { LoginPage } from './pages/LoginPage'
import { ForgotPage, ResetPage } from './pages/PasswordPages'
import { SignupPage } from './pages/SignupPage'
import { PurchasesPage } from './purchases/PurchasesPage'
import { ReportsPage } from './reports/ReportsPage'
import { SettingsPage } from './settings/SettingsPage'
import { ShiftsPage } from './shifts/ShiftsPage'
import { StockPage } from './stock/StockPage'
import { StoresPage } from './stores/StoresPage'
import { TicketsPage } from './tickets/TicketsPage'
import { Loading } from './ui/messages'

/** Every screen but the login needs a session; without one, back to the login. */
function RequireSession() {
  const me = useMe()
  const { pathname } = useLocation()
  if (me.isPending) {
    return <Loading className="grid min-h-dvh place-items-center">Ouverture de la boutique…</Loading>
  }
  if (!me.data) return <Navigate to="/connexion" replace />
  const elsewhere = detour(me.data, pathname)
  if (elsewhere) return <Navigate to={elsewhere} replace />
  return <AppShell me={me.data} />
}

export const routes = [
  { path: '/connexion', element: <LoginPage /> },
  { path: '/inscription', element: <SignupPage /> },
  { path: '/mot-de-passe-oublie', element: <ForgotPage /> },
  { path: '/nouveau-mot-de-passe', element: <ResetPage /> },
  {
    element: <RequireSession />,
    children: [
      { index: true, element: <DashboardPage /> },
      // One route for a list and what is open beside it: the list keeps its place.
      { path: 'tickets/:id?', element: <TicketsPage /> },
      { path: 'caisses/:id?', element: <ShiftsPage /> },
      { path: 'rapports', element: <ReportsPage /> },
      { path: 'articles/:id?', element: <ItemsPage /> },
      { path: 'stock/:section?/:id?', element: <StockPage /> },
      { path: 'fournisseurs/:section?/:id?', element: <PurchasesPage /> },
      { path: 'clients/:id?', element: <CustomersPage /> },
      { path: 'cartes/:id?', element: <CardsPage /> },
      { path: 'employes/heures', element: <HoursPage /> },
      { path: 'employes/:id?', element: <EmployeesPage /> },
      { path: 'magasins', element: <StoresPage /> },
      { path: 'reglages', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
