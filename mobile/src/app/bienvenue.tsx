import { router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { SvgXml } from 'react-native-svg'
import type { Side } from '../lib/saved'
import { useSession } from '../lib/session'
import { font, useColors } from '../lib/theme'
import { Awning } from '../ui/Awning'
import { SOLEY } from '../ui/cards'
import { Halo } from '../ui/Halo'
import { Icon } from '../ui/Icon'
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
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.body}>
        <Sun size={64} color={c.text} spin />
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
          Bonjou !{'\n'}Vous êtes…
        </Text>
        <Text style={[styles.lead, { color: c.muted }]}>Choisissez une fois. Vous pourrez changer dans les réglages.</Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Je vends. Ouvrir la caisse du magasin"
          onPress={() => pick('seller')}
          style={({ pressed }) => [styles.pick, { backgroundColor: c.wall, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
        >
          <View style={styles.awning}>
            <Awning height={30} />
          </View>
          <Text style={[styles.pickTitle, styles.belowAwning, { color: c.onWall }]}>Je vends</Text>
          <Text style={[styles.pickText, { color: c.onWall }]}>Ouvrir la caisse du magasin</Text>
          <View style={[styles.go, { backgroundColor: c.surface }]}>
            <Icon name="next" color={c.text} />
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Je suis client. Mes points, mes cartes, payer avec mon téléphone"
          onPress={() => pick('customer')}
          style={({ pressed }) => [styles.pick, { backgroundColor: c.mango, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
        >
          {/* A Kontwa card peeking from the corner: what a customer gets. */}
          <View style={[styles.deco, { backgroundColor: SOLEY.background }]}>
            <SvgXml xml={SOLEY.xml} width={150} height={150 / SOLEY.ratio} />
          </View>
          <Text style={[styles.pickTitle, { color: c.onMango }]}>Je suis client</Text>
          <Text style={[styles.pickText, { color: c.onMango }]}>Mes points, mes cartes, payer avec mon téléphone</Text>
          <View style={[styles.go, { backgroundColor: c.surface }]}>
            <Icon name="next" color={c.text} />
          </View>
        </Pressable>

        <Text style={[styles.foot, { color: c.muted }]}>Kontwa, la caisse des boutiques d’Haïti</Text>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  body: { flex: 1, paddingHorizontal: 26, paddingTop: 46 },
  title: { fontFamily: font.display, fontSize: 37.6, lineHeight: 38.5, letterSpacing: -0.56, marginTop: 22, marginBottom: 4 },
  lead: { fontFamily: font.text, fontSize: 16.8, lineHeight: 24, marginBottom: 30 },
  pick: { minHeight: 168, borderRadius: 28, padding: 20, marginBottom: 14, justifyContent: 'space-between', overflow: 'hidden' },
  awning: { position: 'absolute', top: 0, left: 0, right: 0 },
  belowAwning: { marginTop: 24 },
  pickTitle: { fontFamily: font.display, fontSize: 24, lineHeight: 26.4 },
  pickText: { fontFamily: font.text, fontSize: 15.7, lineHeight: 22.7, maxWidth: 200 },
  go: { position: 'absolute', right: 18, bottom: 18, width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  deco: {
    position: 'absolute',
    right: -26,
    top: -18,
    borderRadius: 14,
    overflow: 'hidden',
    transform: [{ rotate: '14deg' }],
    elevation: 6,
  },
  foot: { fontFamily: font.text, fontSize: 13.3, textAlign: 'center', marginTop: 'auto', marginBottom: 30 },
})
