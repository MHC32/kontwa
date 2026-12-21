import { router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { Side } from '../lib/saved'
import { useSession } from '../lib/session'
import { font, useColors } from '../lib/theme'
import { Awning } from '../ui/Awning'
import { Sun } from '../ui/Sun'

/** The first screen, once: no shop is known yet, so this is the Kontwa sun and nothing else. */
export default function Welcome() {
  const c = useColors()
  const { chooseSide } = useSession()
  const pick = async (side: Side) => {
    await chooseSide(side)
    router.replace('/')
  }
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Sun size={64} color={c.text} />
      <Text style={[styles.title, { color: c.text }]}>Bonjou !{'\n'}Vous êtes…</Text>
      <Text style={[styles.lead, { color: c.muted }]}>Choisissez une fois. Vous pourrez changer plus tard.</Text>

      <Pressable
        accessibilityRole="button"
        onPress={() => pick('seller')}
        style={({ pressed }) => [styles.pick, { backgroundColor: c.wall, opacity: pressed ? 0.85 : 1 }]}
      >
        <View style={styles.awning}>
          <Awning height={30} />
        </View>
        <Text style={[styles.pickTitle, styles.belowAwning, { color: c.onWall }]}>Je vends</Text>
        <Text style={[styles.pickText, { color: c.onWall }]}>Ouvrir la caisse du magasin</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={() => pick('customer')}
        style={({ pressed }) => [styles.pick, { backgroundColor: c.mango, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={[styles.pickTitle, { color: c.onMango }]}>Je suis client</Text>
        <Text style={[styles.pickText, { color: c.onMango }]}>Mes points, mes cartes, payer avec mon téléphone</Text>
      </Pressable>

      <Text style={[styles.foot, { color: c.muted }]}>Kontwa, la caisse des boutiques d’Haïti</Text>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 26, paddingTop: 40 },
  title: { fontFamily: font.display, fontSize: 38, lineHeight: 40, marginTop: 22 },
  lead: { fontFamily: font.text, fontSize: 17, marginTop: 6, marginBottom: 28 },
  pick: { minHeight: 150, borderRadius: 28, padding: 20, marginBottom: 14, justifyContent: 'flex-end', overflow: 'hidden', gap: 6 },
  awning: { position: 'absolute', top: 0, left: 0, right: 0 },
  belowAwning: { marginTop: 24 },
  pickTitle: { fontFamily: font.display, fontSize: 25 },
  pickText: { fontFamily: font.text, fontSize: 16, maxWidth: 240 },
  foot: { fontFamily: font.text, textAlign: 'center', marginTop: 'auto', marginBottom: 20 },
})
