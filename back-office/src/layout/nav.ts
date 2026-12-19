import { Boxes, ChartColumn, Contact, CreditCard, House, Package, ReceiptText, SlidersHorizontal, Store, Truck, Users, Wallet } from 'lucide-react'

/** One entry per back-office screen; the sidebar and the mobile bar read the same list. */
export const NAV = [
  { to: '/', label: 'Accueil', icon: House },
  { to: '/tickets', label: 'Tickets', icon: ReceiptText },
  { to: '/caisses', label: 'Caisses', icon: Wallet },
  { to: '/rapports', label: 'Rapports', icon: ChartColumn },
  { to: '/articles', label: 'Articles', icon: Package },
  { to: '/stock', label: 'Stock', icon: Boxes },
  { to: '/fournisseurs', label: 'Fournisseurs', icon: Truck },
  { to: '/clients', label: 'Clients', icon: Contact },
  { to: '/cartes', label: 'Cartes', icon: CreditCard },
  { to: '/employes', label: 'Employés', icon: Users },
  { to: '/magasins', label: 'Magasins', icon: Store },
  { to: '/reglages', label: 'Réglages', icon: SlidersHorizontal },
] as const
