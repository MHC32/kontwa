import type { Role } from './auth.js'

// What the owner may allow or not, role by role. The database holds the same lists in two CHECK constraints (0034).
// ponytail: one set per role, not per person; named roles if a shop ever needs two kinds of seller.

/** At the till. Without one of them, a person who has it may still allow the action with their PIN. */
export const TILL_RIGHTS = ['discount', 'cancel', 'refund', 'tickets', 'cash'] as const
/** In the back-office, where a seller never goes. */
export const OFFICE_RIGHTS = ['reports', 'items', 'stock', 'customers', 'team', 'settings'] as const
export const ALL_RIGHTS = [...TILL_RIGHTS, ...OFFICE_RIGHTS] as const

export type TillRight = (typeof TILL_RIGHTS)[number]
export type Right = (typeof ALL_RIGHTS)[number]

/** Read with the role, from employees `e` and businesses `b`. NULL for the owner: see `rightsOf`. */
export const RIGHTS = `CASE e.role WHEN 'seller' THEN b.seller_rights WHEN 'manager' THEN b.manager_rights END`
export const rightsOf = (role: Role, chosen: Right[] | null): readonly Right[] => (role === 'owner' ? ALL_RIGHTS : (chosen ?? []))
