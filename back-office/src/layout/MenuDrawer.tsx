import { LogOut, Moon, Sun, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { NavLink } from 'react-router'
import { type Me, ROLE_LABEL } from '../auth/session'
import { DEFAULT_DESIGN, designOf } from '../cards/designs'
import { imageUrl } from '../lib/image'
import { toggleTheme, useLook } from '../lib/look'
import { useCardRules } from '../settings/settings'
import { StoreLogo } from '../ui/pictures'
import { NAV } from './nav'

const tile = 'flex min-h-[104px] flex-col justify-between rounded-[20px] p-4 font-bold font-display text-lg'
const TONES = ['bg-wall text-on-wall', 'bg-tint text-on-tint']
const foot = 'flex min-h-[50px] flex-1 items-center justify-center gap-2.5 rounded-[14px] border-[1.5px] border-border font-semibold'

const isCards = (to: string) => to === '/cartes'
const OTHERS = NAV.filter(({ to }) => to !== '/' && to !== '/tickets' && to !== '/articles' && !isCards(to))
const CARDS = NAV.find(({ to }) => isCards(to))

/** What the phone's bar has no room for, under the awning of the shop. */
export function MenuDrawer({ me, onSignOut, onClose }: { me: Me; onSignOut: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  const dark = useLook().theme === 'dark'
  const ThemeIcon = dark ? Sun : Moon
  const design = designOf(useCardRules().data?.design ?? DEFAULT_DESIGN)
  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      closedby="any" // a tap outside closes it
      onClose={onClose}
      className="mx-0 mt-auto mb-0 max-h-[92dvh] w-full max-w-none animate-rise overflow-y-auto rounded-t-[30px] bg-surface pb-6 text-text backdrop:bg-[#1a1c33a6] md:hidden"
    >
      <Awning />
      <div className="flex items-center gap-3.5 px-5 pt-3 pb-4">
        <StoreLogo name={me.store.name} src={imageUrl(me.store.logoId)} />
        <p className="min-w-0 flex-1 text-muted">
          <span className="block font-bold font-display text-text text-xl leading-tight">{me.store.name}</span>
          {me.fullName}, {ROLE_LABEL[me.role].toLowerCase()}
        </p>
        <button type="button" onClick={onClose} aria-label="Fermer" className="grid size-11 shrink-0 place-items-center rounded-[10px] hover:bg-wall">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <nav aria-label="Autres pages" className="grid grid-cols-[1.25fr_1fr] gap-3 px-5">
        {CARDS && (
          // The shop's own card, as its customers know it
          <NavLink
            to={CARDS.to}
            onClick={onClose}
            style={{ backgroundColor: design.background, color: design.ink, backgroundImage: `url("${design.art}")` }}
            className={`${tile} row-span-2 bg-[length:auto_100%] bg-right bg-no-repeat`}
          >
            <CARDS.icon className="size-6" aria-hidden="true" />
            <span style={{ backgroundColor: design.background }} className="-mb-1 -ml-1.5 self-start rounded-lg px-1.5 py-0.5">
              {CARDS.label}
            </span>
          </NavLink>
        )}
        {OTHERS.map(({ to, label, icon: Icon }, i) => (
          <NavLink key={to} to={to} onClick={onClose} className={`${tile} ${TONES[i % TONES.length]}`}>
            <Icon className="size-6" aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="flex gap-3 px-5 pt-4">
        <button type="button" onClick={toggleTheme} className={foot}>
          <ThemeIcon className="size-5" aria-hidden="true" />
          {dark ? 'Mode clair' : 'Mode sombre'}
        </button>
        <button type="button" onClick={onSignOut} className={foot}>
          <LogOut className="size-5" aria-hidden="true" />
          Se déconnecter
        </button>
      </div>
    </dialog>
  )
}

function Awning() {
  return (
    <svg viewBox="0 0 384 46" preserveAspectRatio="none" className="block h-[46px] w-full" aria-hidden="true">
      {[0, 48, 96, 144, 192, 240, 288, 336].map((x) => (
        <path key={x} d={`M${x} 0h48v22a24 24 0 0 1-48 0z`} className={x % 96 ? 'fill-wall' : 'fill-accent'} />
      ))}
    </svg>
  )
}
