// Who in the Kontwa team may do what: the "Équipe et rôles" table of the console, line for line.
// ponytail: one fixed set per role; per-person rights if the team ever grows past a handful.

export const TEAM_ROLES = ['founder', 'billing', 'support', 'tech'] as const
export type TeamRole = (typeof TEAM_ROLES)[number]

export const ROLE_LABELS: Record<TeamRole, string> = { founder: 'Fondateur', billing: 'Facturation', support: 'Support', tech: 'Technique' }

export const TEAM_RIGHTS = {
  'shops.read': ['founder', 'billing', 'support', 'tech'], // Voir les commerces
  'payments.record': ['founder', 'billing'], // Enregistrer un paiement
  'support.open': ['founder', 'support', 'tech'], // Ouvrir la vue support
  'devices.block': ['founder', 'support', 'tech'], // Bloquer un appareil
  'health.read': ['founder', 'support', 'tech'], // Voir la santé
  'team.manage': ['founder'], // Gérer l'équipe
  // Not in the table: the journal shows everyone's work, so it stays with those who answer for the team.
  'audit.read': ['founder'],
  // Suspendre, offrir des mois, rembourser: asked by a founder, applied only once the other founder agrees (requests.ts).
  'grave.request': ['founder'],
} as const satisfies Record<string, readonly TeamRole[]>

export type TeamRight = keyof typeof TEAM_RIGHTS

export const can = (role: TeamRole, right: TeamRight) => (TEAM_RIGHTS[right] as readonly TeamRole[]).includes(role)

/** The minimum length of a reason, as the console asks: a word or two is not a reason. */
export const REASON_MIN = 8
