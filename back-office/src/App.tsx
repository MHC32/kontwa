import { Loader2 } from 'lucide-react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { useMe } from './auth/session'
import { AppShell } from './layout/AppShell'
import { ComingSoon } from './pages/ComingSoon'
import { LoginPage } from './pages/LoginPage'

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
      { path: 'tickets', element: <ComingSoon title="Tickets" lot="lot 2" /> },
      { path: 'articles', element: <ComingSoon title="Articles" lot="lot 3" /> },
      { path: 'employes', element: <ComingSoon title="Employés" lot="lot 4" /> },
      { path: 'reglages', element: <ComingSoon title="Réglages" lot="lot 5" /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]

const router = createBrowserRouter(routes)

export function App() {
  return <RouterProvider router={router} />
}
