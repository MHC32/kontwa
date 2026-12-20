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
  order: 'Commande',
  here: 'Sur place',
  takeaway: 'À emporter',
  delivery: 'Livraison',
  bill: 'Addition',
  unpaid: 'pas encore payée',
  due: 'Montant dû',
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
  order: 'Kòmand',
  here: 'Sou plas',
  takeaway: 'Pou pote ale',
  delivery: 'Livrezon',
  bill: 'Fakti',
  unpaid: 'poko peye',
  due: 'Pou peye',
  earned: 'Pwen ou fè',
  points: 'Pwen ou genyen',
  phone: 'Tel.',
  taxNumber: 'NIF',
}

export const WORDS = { fr, ht }
