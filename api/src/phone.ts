import { z } from 'zod'

/** A phone number in the one form we store, "+50937001234". Eight digits alone are a Haitian number. */
export function normalizePhone(typed: string): string | null {
  const text = typed.replace(/[\s().-]/g, '')
  if (/^[2-5]\d{7}$/.test(text)) return `+509${text}`
  const international = text.replace(/^00/, '+').replace(/^509(?=\d{8}$)/, '+509')
  return /^\+[1-9]\d{7,14}$/.test(international) ? international : null
}

export const phoneSchema = z
  .string()
  .max(30)
  .transform((typed, ctx) => {
    const phone = normalizePhone(typed)
    if (phone) return phone
    ctx.addIssue({ code: 'custom', message: 'Numéro de téléphone invalide' })
    return z.NEVER
  })
