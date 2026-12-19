import { Navigate } from 'react-router'
import { useMe } from './auth/session'
import { CategoriesPage } from './catalog/CategoriesPage'
import { ItemPage } from './catalog/ItemPage'
import { ItemsPage } from './catalog/ItemsPage'
import { DashboardPage } from './dashboard/DashboardPage'
import { EmployeePage } from './employees/EmployeePage'
import { EmployeesPage } from './employees/EmployeesPage'
import { AppShell } from './layout/AppShell'
import { LoginPage } from './pages/LoginPage'
import { SettingsPage } from './settings/SettingsPage'
import { TicketPage } from './tickets/TicketPage'
import { TicketsPage } from './tickets/TicketsPage'
import { Loading } from './ui/messages'

/** Every screen but the login needs a session; without one, back to the login. */
function RequireSession() {
  const me = useMe()
  if (me.isPending) {
    return <Loading className="grid min-h-dvh place-items-center">Ouverture de la boutique…</Loading>
  }
  if (!me.data) return <Navigate to="/connexion" replace />
  return <AppShell me={me.data} />
}

export const routes = [
  { path: '/connexion', element: <LoginPage /> },
  {
    element: <RequireSession />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'tickets', element: <TicketsPage /> },
      { path: 'tickets/:id', element: <TicketPage /> },
      { path: 'articles', element: <ItemsPage /> },
      { path: 'articles/categories', element: <CategoriesPage /> },
      { path: 'articles/nouveau', element: <ItemPage /> },
      { path: 'articles/:id', element: <ItemPage /> },
      { path: 'employes', element: <EmployeesPage /> },
      { path: 'employes/nouveau', element: <EmployeePage /> },
      { path: 'employes/:id', element: <EmployeePage /> },
      { path: 'reglages', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
