import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { Sun } from '../../ui/Sun'

/** The customer side. Signing in waits for a choice: an SMS code costs money per message, other ways do not. */
export default function CustomerHome() {
  const c = useColors()
  const { chooseSide } = useSession()
  const back = async () => {
    await chooseSide(null)
    router.replace('/')
  }
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Sun size={52} color={c.text} />
      <Text style={[styles.title, { color: c.text }]}>Mes points, bientôt ici</Text>
      <Text style={[styles.lead, { color: c.muted }]}>
        Vous verrez vos points et vos cartes de chaque magasin, et vous paierez en approchant votre téléphone.
      </Text>
      <View style={styles.foot}>
        <Button label="Je suis vendeur" kind="plain" onPress={back} />
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 26, paddingTop: 40 },
  title: { fontFamily: font.display, fontSize: 32, marginTop: 22 },
  lead: { fontFamily: font.text, fontSize: 17, marginTop: 8 },
  foot: { marginTop: 'auto' },
})
