import {
  Boxes,
  ChartColumn,
  Contact,
  CreditCard,
  House,
  type LucideIcon,
  Package,
  ReceiptText,
  SlidersHorizontal,
  Store,
  Truck,
  Users,
  Wallet,
} from 'lucide-react'
import type { Right } from '../auth/rights'
import type { Me } from '../auth/session'

/** One entry per back-office screen; the sidebar and the mobile bar read the same list. `right`: hidden without it. */
type Entry = { to: string; label: string; icon: LucideIcon; right?: Right }
export const NAV: readonly Entry[] = [
  { to: '/', label: 'Accueil', icon: House, right: 'reports' },
  { to: '/tickets', label: 'Tickets', icon: ReceiptText, right: 'tickets' },
  { to: '/caisses', label: 'Caisses', icon: Wallet },
  { to: '/rapports', label: 'Rapports', icon: ChartColumn, right: 'reports' },
  { to: '/articles', label: 'Articles', icon: Package, right: 'items' },
  { to: '/stock', label: 'Stock', icon: Boxes, right: 'stock' },
  { to: '/fournisseurs', label: 'Fournisseurs', icon: Truck, right: 'stock' },
  { to: '/clients', label: 'Clients', icon: Contact },
  { to: '/cartes', label: 'Cartes', icon: CreditCard },
  { to: '/employes', label: 'Employés', icon: Users, right: 'team' },
  { to: '/magasins', label: 'Magasins', icon: Store },
  { to: '/reglages', label: 'Réglages', icon: SlidersHorizontal, right: 'settings' },
]

export const navFor = (me: Pick<Me, 'rights'>) => NAV.filter(({ right }) => !right || me.rights.includes(right))

/** Where to go instead of a page this person may not open, or null when they may. */
export function detour(me: Pick<Me, 'rights'>, pathname: string): string | null {
  const page = NAV.find(({ to }) => (to === '/' ? pathname === '/' : pathname.startsWith(to)))
  return !page?.right || me.rights.includes(page.right) ? null : navFor(me)[0]!.to
}
