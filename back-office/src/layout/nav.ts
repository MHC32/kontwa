import { LayoutDashboard, Package, Receipt, Settings, Users } from 'lucide-react'

/** One entry per back-office screen; the sidebar and the mobile bar read the same list. */
export const NAV = [
  { to: '/', label: 'Tableau de bord', short: 'Accueil', icon: LayoutDashboard },
  { to: '/tickets', label: 'Tickets', short: 'Tickets', icon: Receipt },
  { to: '/articles', label: 'Articles', short: 'Articles', icon: Package },
  { to: '/employes', label: 'Employés', short: 'Équipe', icon: Users },
  { to: '/reglages', label: 'Réglages', short: 'Réglages', icon: Settings },
] as const
