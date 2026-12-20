import { useState } from 'react'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { bearer } from '../lib/bearer'
import { Field, fieldClass } from '../ui/fields'
import { useMe } from './session'

export const TILL_RIGHTS = ['tickets', 'cancel', 'refund', 'discount', 'cash'] as const
export const OFFICE_RIGHTS = ['reports', 'items', 'stock', 'customers', 'team', 'settings'] as const
export const EVERY_RIGHT = [...TILL_RIGHTS, ...OFFICE_RIGHTS]
export type TillRight = (typeof TILL_RIGHTS)[number]
export type Right = TillRight | (typeof OFFICE_RIGHTS)[number]

export const RIGHT_LABEL: Record<Right, string> = {
  tickets: 'Voir les ventes des autres',
  cancel: 'Annuler une vente',
  refund: 'Rembourser un client',
  discount: 'Donner une remise réservée',
  cash: 'Ajouter ou sortir de l’argent sans vente',
  reports: 'Voir l’accueil et les rapports',
  items: 'Modifier les articles et les prix',
  stock: 'Gérer le stock et les achats',
  customers: 'Modifier les clients et leurs cartes',
  team: 'Gérer les vendeurs et leurs heures',
  settings: 'Changer les réglages',
}

/** For the back-office, where there is no PIN to ask for: the button is there or it is not. */
export const useHasRight = (right: Right) => useMe().data?.rights.includes(right) ?? false

/**
 * Whether an action may be offered. Someone without the right still gets it at the till, with one more box:
 * the PIN of a person who has it. The API has the last word; this only avoids offering what it would refuse.
 */
export function useRight(right: TillRight) {
  const rights = useMe().data?.rights
  const [pin, setPin] = useState('')
  const atTill = bearer() !== null
  const has = rights ? rights.includes(right) : !atTill
  const asksPin = !has && atTill
  return {
    offered: has || asksPin,
    asksPin,
    ready: !asksPin || /^\d{4}$/.test(pin),
    body: asksPin ? { approverPin: pin } : {},
    field: asksPin && <ApproverPin pin={pin} onChange={setPin} />,
  }
}

const ApproverPin = ({ pin, onChange }: { pin: string; onChange: (pin: string) => void }) => (
  <Field label="PIN d’un responsable" hint="Cette personne autorise cette action seulement. Son nom reste sur le ticket ou la caisse.">
    <input
      {...PIN_INPUT}
      type="password"
      value={pin}
      onChange={(e) => onChange(e.target.value)}
      className={`${fieldClass} text-center text-2xl tracking-[.5em]`}
    />
  </Field>
)
