import type { ImageSourcePropType } from 'react-native'

/** The card collection of the back-office (back-office/src/cards/designs.ts), drawn for Kontwa. The art lies on its background. */
export const CARDS = {
  soley: { art: require('../../assets/cards/soley.webp'), background: '#ffcb47', ink: '#4a1c2c' },
  auvan: { art: require('../../assets/cards/auvan.webp'), background: '#35409c', ink: '#ffffff' },
  'gwo-k': { art: require('../../assets/cards/gwo-k.webp'), background: '#eef0ff', ink: '#2b3060' },
  panyen: { art: require('../../assets/cards/panyen.webp'), background: '#0d6b68', ink: '#ffffff' },
  madras: { art: require('../../assets/cards/madras.webp'), background: '#2a2163', ink: '#ffffff' },
  taptap: { art: require('../../assets/cards/taptap.webp'), background: '#2b1f63', ink: '#ffffff' },
  lanme: { art: require('../../assets/cards/lanme.webp'), background: '#d5e9ff', ink: '#133a6b' },
  bannann: { art: require('../../assets/cards/bannann.webp'), background: '#0f5c44', ink: '#ffffff' },
} satisfies Record<string, { art: ImageSourcePropType; background: string; ink: string }>

/** A design this version does not know yet shows as the default one. */
export const cardOf = (design: string) => CARDS[design as keyof typeof CARDS] ?? CARDS.soley
