import { Menu, Nfc } from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import type { Me } from '../auth/session'
import { MenuDrawer } from './MenuDrawer'
import { navFor } from './nav'

const tab = 'flex flex-col items-center gap-1 rounded-xl pt-3 pb-2.5 text-[12.5px]'
const tabTone = (active: boolean) => (active ? 'font-bold text-link [&>svg]:fill-wall' : 'font-medium text-muted')

// What an owner opens every day. Everything else is one tap away, in the drawer, so a new screen never squeezes the bar.
const DAILY = ['/', '/tickets', '/articles']

/** The phone's navigation: the shop counter, with the flower of the Solèy card to take a payment. */
export function CounterBar({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const inDrawer = !DAILY.some((to) => (to === '/' ? pathname === '/' : pathname.startsWith(to)))
  const pages = navFor(me)
  const [home, tickets, items] = DAILY.map((daily) => {
    const page = pages.find(({ to }) => to === daily)
    if (!page) return <span key={daily} /> // its place stays empty: the flower is always in the middle
    const { to, label, icon: Icon } = page
    return (
      <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `${tab} ${tabTone(isActive)}`}>
        <Icon className="size-6" aria-hidden="true" />
        {label}
      </NavLink>
    )
  })
  return (
    <>
      <nav
        aria-label="Navigation principale"
        className="fixed inset-x-0 bottom-0 z-10 flex h-[84px] drop-shadow-[0_-8px_18px_rgb(29_32_64/.16)] md:hidden"
      >
        <div className="grid flex-1 grid-cols-2 rounded-tl-3xl bg-surface pl-1.5">
          {home}
          {tickets}
        </div>
        <div className="relative -mx-px w-[112px]">
          {/* The bar dips under the flower. Only this piece has a fixed width: the curve never stretches. */}
          <svg viewBox="0 0 112 84" className="absolute inset-0 size-full fill-surface" aria-hidden="true">
            <path d="M0 0C8 0 10 6 13 14A46 46 0 0 0 99 14C102 6 104 0 112 0V84H0z" />
          </svg>
          <NavLink
            to="/cartes/encaisser"
            className="group absolute inset-x-0 -top-8 flex flex-col items-center rounded-xl font-bold text-[12.5px] text-text"
          >
            <span className="relative mb-1.5 grid size-[76px] place-items-center">
              <svg
                viewBox="0 0 100 100"
                className="absolute inset-0 size-full transition-transform duration-500 group-hover:rotate-60 group-active:rotate-60 motion-reduce:transition-none"
                aria-hidden="true"
              >
                <path className="fill-accent" d={petals(50, 8)} />
                <path fill="#ffcb47" d={petals(37, 6)} />
              </svg>
              <Nfc className="relative size-7 text-[#4a1c2c]" strokeWidth={2.3} aria-hidden="true" />
            </span>
            Encaisser
          </NavLink>
        </div>
        <div className="grid flex-1 grid-cols-2 rounded-tr-3xl bg-surface pr-1.5">
          {items}
          <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`${tab} ${tabTone(inDrawer)}`}>
            <Menu className="size-6" aria-hidden="true" />
            Menu
          </button>
        </div>
      </nav>
      {open && <MenuDrawer me={me} onSignOut={onSignOut} onClose={() => setOpen(false)} />}
    </>
  )
}

/** A flower of twelve petals around (50, 50): its edge goes `depth` in and out from the radius. */
function petals(radius: number, depth: number) {
  const points = Array.from({ length: 241 }, (_, i) => {
    const angle = (i / 240) * 2 * Math.PI
    const r = radius - depth + depth * Math.abs(Math.sin(6 * angle))
    return `${(50 + r * Math.cos(angle)).toFixed(1)} ${(50 + r * Math.sin(angle)).toFixed(1)}`
  })
  return `M${points.join('L')}z`
}
