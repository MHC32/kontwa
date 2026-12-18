import { LogOut, Moon, Sun } from 'lucide-react'
import { NavLink, Outlet, useNavigate } from 'react-router'
import { type Me, useLogout } from '../auth/session'
import { initials } from '../lib/format'
import { useTheme } from '../lib/theme'
import { Logo } from './Logo'
import { NAV } from './nav'

const ROLE_LABEL: Record<Me['role'], string> = { owner: 'Propriétaire', manager: 'Gestionnaire', seller: 'Vendeur' }

/** Sidebar on large screens, bottom bar on phones: the owner often checks her numbers on her phone. */
export function AppShell({ me }: { me: Me }) {
  const { theme, toggle } = useTheme()
  const logout = useLogout()
  const navigate = useNavigate()
  const signOut = () => logout.mutate(undefined, { onSettled: () => navigate('/connexion', { replace: true }) })

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[16rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-border border-r px-5 py-7 md:flex">
        <Logo />
        <nav aria-label="Navigation principale" className="mt-10 flex flex-col gap-1.5">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `relative flex items-center gap-3 rounded-lg px-4 py-3 font-medium text-[15px] transition-colors ${
                  isActive
                    ? 'bg-primary-soft text-primary before:absolute before:top-2 before:-left-5 before:h-8 before:w-1 before:rounded-r before:bg-primary dark:text-text'
                    : 'text-muted hover:text-text'
                }`
              }
            >
              <Icon className="size-5" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-1.5">
          <button type="button" onClick={toggle} className="flex items-center gap-3 rounded-lg px-4 py-3 text-[15px] text-muted hover:text-text">
            {theme === 'dark' ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
            {theme === 'dark' ? 'Thème clair' : 'Thème sombre'}
          </button>
          <button type="button" onClick={signOut} className="flex items-center gap-3 rounded-lg px-4 py-3 text-[15px] text-muted hover:text-text">
            <LogOut className="size-5" aria-hidden="true" />
            Se déconnecter
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col pb-20 md:pb-0">
        <header className="flex items-center justify-between gap-4 px-5 py-5 md:px-10 md:py-7">
          <div className="md:hidden">
            <Logo />
          </div>
          <p className="hidden text-muted text-sm md:block">{me.store.name}</p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={toggle} className="rounded-full p-2 text-muted hover:text-text md:hidden" aria-label="Changer de thème">
              {theme === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
            </button>
            <div className="hidden text-right sm:block">
              <p className="font-semibold text-sm">{me.fullName}</p>
              <p className="text-muted text-xs">{ROLE_LABEL[me.role]}</p>
            </div>
            <span className="grid size-10 place-items-center rounded-full bg-primary font-semibold text-sm text-white" aria-hidden="true">
              {initials(me.fullName)}
            </span>
            <button type="button" onClick={signOut} className="rounded-full p-2 text-muted hover:text-text md:hidden" aria-label="Se déconnecter">
              <LogOut className="size-5" />
            </button>
          </div>
        </header>
        <main className="flex-1 px-5 pb-10 md:px-10">
          <Outlet />
        </main>
      </div>

      <nav aria-label="Navigation principale" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-border border-t bg-surface md:hidden">
        {NAV.map(({ to, short, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => `flex flex-col items-center gap-1 py-2.5 text-[11px] ${isActive ? 'text-primary' : 'text-muted'}`}
          >
            <Icon className="size-5" aria-hidden="true" />
            {short}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
