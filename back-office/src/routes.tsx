import { Loader2 } from 'lucide-react'
import { Navigate } from 'react-router'
import { useMe } from './auth/session'
import { CategoriesPage } from './catalog/CategoriesPage'
import { ItemPage } from './catalog/ItemPage'
import { ItemsPage } from './catalog/ItemsPage'
import { EmployeePage } from './employees/EmployeePage'
import { EmployeesPage } from './employees/EmployeesPage'
import { AppShell } from './layout/AppShell'
import { ComingSoon } from './pages/ComingSoon'
import { LoginPage } from './pages/LoginPage'
import { TicketPage } from './tickets/TicketPage'
import { TicketsPage } from './tickets/TicketsPage'

/** Every screen but the login needs a session; without one, back to the login. */
function RequireSession() {
  const me = useMe()
  if (me.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label="Chargement">
        <Loader2 className="size-8 animate-spin text-primary" />
      </div>
    )
  }
  if (!me.data) return <Navigate to="/connexion" replace />
  return <AppShell me={me.data} />
}

export const routes = [
  { path: '/connexion', element: <LoginPage /> },
  {
    element: <RequireSession />,
    children: [
      // Loaded on demand: the chart library stays out of the login screen's download.
      { index: true, lazy: () => import('./dashboard/DashboardPage').then((m) => ({ Component: m.DashboardPage })) },
      { path: 'tickets', element: <TicketsPage /> },
      { path: 'tickets/:id', element: <TicketPage /> },
      { path: 'articles', element: <ItemsPage /> },
      { path: 'articles/categories', element: <CategoriesPage /> },
      { path: 'articles/nouveau', element: <ItemPage /> },
      { path: 'articles/:id', element: <ItemPage /> },
      { path: 'employes', element: <EmployeesPage /> },
      { path: 'employes/nouveau', element: <EmployeePage /> },
      { path: 'employes/:id', element: <EmployeePage /> },
      { path: 'reglages', element: <ComingSoon title="Réglages" lot="lot 5" /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
