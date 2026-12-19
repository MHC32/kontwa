import { LogOut, Moon, Sun } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router'
import { type Me, ROLE_LABEL, useLogout } from '../auth/session'
import { imageUrl } from '../lib/image'
import { rememberStore } from '../lib/known-store'
import { toggleTheme, useLook } from '../lib/look'
import { StoreLogo } from '../ui/pictures'
import { Toaster } from '../ui/Toaster'
import { NAV } from './nav'

const footButton = 'flex items-center gap-3 rounded-l-[10px] px-3.5 py-2.5 text-left hover:bg-wall-deep'
const topButton = 'rounded-[10px] p-2.5 hover:bg-wall-deep'

/** Sidebar on large screens, bottom bar on phones: the owner often checks her numbers on her phone. */
export function AppShell({ me }: { me: Me }) {
  const dark = useLook().theme === 'dark'
  const ThemeIcon = dark ? Sun : Moon
  const logout = useLogout()
  const navigate = useNavigate()
  const signOut = () => logout.mutate(undefined, { onSettled: () => navigate('/connexion', { replace: true }) })

  const { store } = me
  const logo = imageUrl(store.logoId)
  useEffect(() => rememberStore(store), [store])

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[14.5rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto bg-wall py-7 pl-5 text-on-wall md:flex">
        <div className="flex items-center gap-3 pr-3">
          <StoreLogo name={store.name} src={logo} />
          <div className="min-w-0">
            <p className="font-bold font-display text-[1.2rem] leading-tight">{store.name}</p>
            {store.address && <p className="truncate text-on-soft text-sm">{store.address.split(',')[0]}</p>}
          </div>
        </div>
        <nav aria-label="Navigation principale" className="mt-9 flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-l-[10px] px-3.5 py-3 ${isActive ? 'bg-bg font-bold text-text' : 'font-medium text-on-soft hover:bg-wall-deep'}`
              }
            >
              <Icon className="size-5" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col pt-6 text-on-soft">
          <p className="mb-2 px-3.5 text-sm">
            <span className="block font-bold text-on-wall">{me.fullName}</span>
            {ROLE_LABEL[me.role]}
          </p>
          <button type="button" onClick={toggleTheme} className={footButton}>
            <ThemeIcon className="size-5" aria-hidden="true" />
            {dark ? 'Mode clair' : 'Mode sombre'}
          </button>
          <button type="button" onClick={signOut} className={footButton}>
            <LogOut className="size-5" aria-hidden="true" />
            Se déconnecter
          </button>
          <p className="mt-4 px-3.5 text-[13px]">Propulsé par Kontwa</p>
        </div>
      </aside>

      <div className="min-w-0 pb-20 md:pb-0">
        <header className="flex items-center justify-between gap-3 bg-wall px-5 py-2.5 text-on-wall md:hidden">
          <span className="flex min-w-0 items-center gap-3">
            <StoreLogo name={store.name} src={logo} size="small" />
            <span className="truncate font-bold font-display text-lg">{store.name}</span>
          </span>
          <span className="flex">
            <button type="button" onClick={toggleTheme} className={topButton} aria-label={dark ? 'Mode clair' : 'Mode sombre'}>
              <ThemeIcon className="size-5" aria-hidden="true" />
            </button>
            <button type="button" onClick={signOut} className={topButton} aria-label="Se déconnecter">
              <LogOut className="size-5" aria-hidden="true" />
            </button>
          </span>
        </header>
        <main className="px-5 pt-7 pb-12 md:px-[clamp(1.5rem,3vw,2.8rem)] md:pt-9">
          <Outlet />
        </main>
      </div>

      <nav aria-label="Navigation principale" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-6 bg-wall md:hidden">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex flex-col items-center gap-1 pt-3 pb-3.5 text-xs ${isActive ? 'bg-bg font-bold text-text' : 'text-on-soft'}`
            }
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>
      <Toaster />
    </div>
  )
}
