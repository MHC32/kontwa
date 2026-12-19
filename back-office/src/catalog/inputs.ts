import { parseDecimal } from '../lib/format'

// The browser checks these before sending, and says what is wrong next to the field.
export const AMOUNT = {
  inputMode: 'decimal',
  pattern: '\\s*(\\d\\s*){1,6}([.,]\\d{1,2})?\\s*',
  title: 'Un montant, par exemple 750 ou 750,50',
} as const
export const UNITS = { inputMode: 'numeric', pattern: '\\s*(\\d\\s*){1,6}', title: 'Un nombre entier' } as const
export const KILOS = { inputMode: 'decimal', pattern: '\\s*(\\d\\s*){1,6}([.,]\\d{1,3})?\\s*', title: 'Un poids en kg, par exemple 2,5' } as const

export const toQuantity = (text: string) => {
  const thousandths = parseDecimal(text, 3)
  return thousandths === null ? null : thousandths / 1000
}
