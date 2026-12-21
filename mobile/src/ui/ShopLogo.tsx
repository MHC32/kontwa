import { Image, StyleSheet, Text, View } from 'react-native'
import { imageUrl } from '../lib/api'
import { font, useColors } from '../lib/theme'

/** The shop's own logo, sent by the server with the shop. Without one, its first letter: never the Kontwa sun. */
export function ShopLogo({ name, logoId, size = 62 }: { name: string; logoId: string | null; size?: number }) {
  const c = useColors()
  const box = { width: size, height: size, borderRadius: size / 3.1 }
  if (logoId) return <Image source={{ uri: imageUrl(logoId) }} style={[box, styles.image]} accessibilityLabel={`Logo de ${name}`} />
  return (
    <View style={[box, styles.letter, { backgroundColor: c.mango }]} accessibilityLabel={`Logo de ${name}`}>
      <Text style={{ fontFamily: font.display, fontSize: size * 0.46, color: c.onMango }}>{name.trim().charAt(0).toUpperCase()}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  image: { backgroundColor: '#fff' },
  letter: { alignItems: 'center', justifyContent: 'center' },
})
