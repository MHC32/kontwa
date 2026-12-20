import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { refundWithTaxes } from '../lib/format'
import { GiveReceipt } from './PaperReceipt'
import { NO_TEXTS, type PaperTicket, paperText, readPaper, whatsappUrl } from './paper'

const SALE: PaperTicket = {
  code: 'KT-42',
  createdAt: '2026-12-20T15:30:00Z',
  totalCents: 23_000,
  roundingCents: 0,
  discounts: [],
  note: null,
  customer: { id: 1, name: 'Nadia', phone: '+50937001234' },
  taxes: [
    { name: 'TCA', rate: 1000, included: true, cents: 2_000 },
    { name: 'Service', rate: 500, included: false, cents: 1_000 },
  ],
  items: [
    {
      lineId: 1,
      name: 'Griot',
      options: [{ name: 'Pikliz' }],
      quantity: 2,
      soldBy: 'unit',
      unitPriceCents: 11_000,
      lineTotalCents: 22_000,
      discountCents: 0,
    },
  ],
  payments: [{ name: 'Espèces', amountCents: 23_000, tenderedCents: 25_000, changeCents: 2_000 }],
}
const texts = { ...NO_TEXTS, footer: 'Mèsi', address: 'Delmas 33', phone: '+50937000000' }
const spaces = (text: string) => text.replace(/\u00a0/g, ' ')

it('says the same thing in both languages', () => {
  const fr = spaces(paperText('Boutik', readPaper(SALE, { texts, servedBy: 'Jean' })))
  expect(fr).toContain('*Boutik*\nDelmas 33\nTél. +509 3700 0000')
  expect(fr).toContain('2 × Griot : 220,00\n  Pikliz')
  expect(fr).toContain('Service 5 % : 10,00\n*Total : 230,00 HTG*\nTCA 10 %, compris : 20,00\nEspèces : 250,00\nMonnaie rendue : 20,00')
  expect(fr.endsWith('\n\nMèsi')).toBe(true)
  const ht = spaces(paperText('Boutik', readPaper(SALE, { texts: { ...texts, language: 'ht' }, servedBy: 'Jean' })))
  expect(ht).toContain('Resi : KT-42\n20/12/2026')
  expect(ht).toContain('Monnen : 20,00')
})

it('prints the paper alone, then takes it away, and opens WhatsApp on the customer', async () => {
  const print = vi.fn(() => expect(document.querySelector('.print-only')).toHaveTextContent('Griot'))
  vi.stubGlobal('print', print)
  const paper = readPaper(SALE, { texts, servedBy: 'Jean' })
  render(<GiveReceipt store="Boutik" logo={null} paper={paper} phone={SALE.customer?.phone} />)
  await userEvent.click(screen.getByRole('button', { name: 'Imprimer' }))
  expect(print).toHaveBeenCalledOnce()
  expect(document.querySelector('.print-only')).toBeNull()
  expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toMatch(/^https:\/\/wa\.me\/50937001234\?text=\*Boutik\*|%2ABoutik/)
  expect(whatsappUrl(null, 'a b')).toBe('https://wa.me/?text=a%20b')
})

it('gives back the taxes paid on top, to the cent, in three refunds', () => {
  const line = { lineTotalCents: 33_000, quantity: 3, addedTaxes: [1_020, 77] }
  let refundedCents = 0
  const parts = [3, 2, 1].map((refundable) => {
    const cents = refundWithTaxes({ ...line, refundable, refundedCents }, 1)
    refundedCents += 11_000
    return cents
  })
  expect(parts.reduce((a, b) => a + b)).toBe(34_097)
})
