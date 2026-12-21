import { type Product, totals, withItem } from '../../shared/basket'
import { formatHtg } from '../../shared/money'

const rice: Product = {
  id: 1,
  name: 'Riz',
  categoryId: null,
  barcode: null,
  soldBy: 'unit',
  priceCents: 25_000,
  stock: 10,
  trackStock: true,
  photoId: null,
  familyId: null,
  familyName: null,
  optionValues: null,
  color: null,
  description: null,
  modifierIds: [],
  taxes: [{ id: 1, name: 'TCA', rate: 1000, included: false }],
}

// The phone counts with the same code as the web till: here only that it reaches it and gets the same figures.
test('two of an item, 10 % off, then the tax on what is left', () => {
  const lines = withItem(withItem([], rice, 1, 25_000), rice, 1, 25_000)
  const { gross, off, total } = totals({ lines, discounts: [{ id: 1, name: 'Fidélité', kind: 'percent', value: 1000 }] })
  expect([gross, off, total]).toEqual([50_000, 5_000, 49_500])
  expect(formatHtg(total).replace(/\s/g, ' ')).toBe('495,00 HTG')
})
