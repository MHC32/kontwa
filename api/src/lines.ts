import { z } from 'zod'

/** The same item with the same extras is one line; with other extras, another line. */
export const lineKey = (line: { productId: number; optionIds: number[] }) =>
  `${line.productId}:${[...line.optionIds].sort((a, b) => a - b).join('+')}`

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
    }),
  )
  .min(1)
  .refine((items) => new Set(items.map(lineKey)).size === items.length, 'Duplicate line')
