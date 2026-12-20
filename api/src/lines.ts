import { z } from 'zod'

/** The same item with the same extras and the same note is one line; otherwise, another line. */
export const lineKey = (line: { productId: number; optionIds: number[]; note?: string | null }) =>
  `${line.productId}:${[...line.optionIds].sort((a, b) => a - b).join('+')}:${line.note ?? ''}`

// Kilograms to the gram for items sold by weight; whole units otherwise (checked per item).
export const lineQuantity = z
  .number()
  .positive()
  .max(10_000)
  .refine((q) => Math.abs(q * 1000 - Math.round(q * 1000)) < 1e-6, 'At most 3 decimals')

/** What a till puts on a ticket, sold or put aside. */
export const linesSchema = z
  .array(
    z.object({
      productId: z.number().int().positive(),
      quantity: lineQuantity,
      unitPriceCents: z.number().int().positive().max(100_000_000).optional(), // only for items without a price
      optionIds: z.array(z.number().int().positive()).max(50).default([]), // extras and choices, see modifiers.ts
      note: z.string().trim().max(100).default(''), // "sans piment"
    }),
  )
  .min(1)
  .refine((items) => new Set(items.map(lineKey)).size === items.length, 'Duplicate line')
