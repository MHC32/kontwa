import { Image, type ImageStyle, type StyleProp } from 'react-native'
import { cardOf } from '../lib/cards'

/** A Kontwa card, at the size of a bank card seen from the front. */
export function CardArt({ design, width, style }: { design: string; width: number; style?: StyleProp<ImageStyle> }) {
  const card = cardOf(design)
  return <Image source={card.art} style={[{ width, height: width / 1.586, borderRadius: width / 14.6, backgroundColor: card.background }, style]} />
}
