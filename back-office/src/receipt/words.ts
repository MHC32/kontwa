/** The two languages a customer may read on paper. The screens stay in French. */
export type ReceiptLanguage = 'fr' | 'ht'

const fr = {
  ticket: 'Ticket',
  servedBy: 'Servi par',
  customer: 'Client',
  refund: 'Remboursement',
  ofSale: 'de la vente',
  total: 'Total',
  givenBack: 'Rendu',
  rounding: 'Arrondi',
  change: 'Monnaie rendue',
  inside: 'compris', // "TCA 10 %, compris"
  left: 'Reste sur la carte',
  note: 'Note',
  earned: 'Points gagnés',
  points: 'Vos points',
  phone: 'Tél.',
  taxNumber: 'NIF',
}

const ht: typeof fr = {
  ticket: 'Resi',
  servedBy: 'Moun ki sèvi w',
  customer: 'Kliyan',
  refund: 'Ranbousman',
  ofSale: 'pou vant',
  total: 'Total',
  givenBack: 'Nou remèt',
  rounding: 'Awondi',
  change: 'Monnen',
  inside: 'ladan l',
  left: 'Rès sou kat la',
  note: 'Nòt',
  earned: 'Pwen ou fè',
  points: 'Pwen ou genyen',
  phone: 'Tel.',
  taxNumber: 'NIF',
}

export const WORDS = { fr, ht }
