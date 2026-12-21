import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { ShopLogo } from '../../ui/ShopLogo'

/** The seller is in. Selling itself is lot B: for now, who is in, and the door out. */
export default function SellerHome() {
  const c = useColors()
  const { till, shift, start } = useSession()
  if (!till || !shift) return null
  const leave = () => {
    start(null)
    router.replace('/vendeur/pin')
  }
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.head}>
        <ShopLogo name={till.name} logoId={till.logoId} size={42} />
        <View>
          <Text style={[styles.shop, { color: c.text }]}>{till.name}</Text>
          <Text style={[styles.who, { color: c.muted }]}>{shift.seller.fullName}</Text>
        </View>
      </View>
      <Text style={[styles.title, { color: c.text }]}>Bonjou, {shift.seller.fullName.split(' ')[0]} !</Text>
      <Text style={[styles.lead, { color: c.muted }]}>La vente arrive dans le prochain lot.</Text>
      <View style={styles.foot}>
        <Button label="Fermer ma session" kind="plain" onPress={leave} />
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  shop: { fontFamily: font.display, fontSize: 18 },
  who: { fontFamily: font.text, fontSize: 14 },
  title: { fontFamily: font.display, fontSize: 32, marginTop: 40 },
  lead: { fontFamily: font.text, fontSize: 16, marginTop: 6 },
  foot: { marginTop: 'auto' },
})
