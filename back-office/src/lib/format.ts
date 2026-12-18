const htg = new Intl.NumberFormat('fr-HT', { style: 'currency', currency: 'HTG', currencyDisplay: 'code' })

/** 195000 cents → "1 950,00 HTG". Cents stay integers until this last step. */
// Intl separates thousands with a narrow no-break space, nearly invisible in Plus Jakarta Sans: use a regular one.
export const formatHtg = (cents: number) => htg.format(cents / 100).replace(/\u202f/g, '\u00a0')

/** Initials for an avatar: "Patronne Démo" → "PD". */
export const initials = (fullName: string) =>
  fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('')
