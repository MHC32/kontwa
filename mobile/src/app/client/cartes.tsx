import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatHtg, plural } from '../../../../shared/money'
import { cardOf } from '../../lib/cards'
import { useMe } from '../../lib/customer'
import { font, useColors } from '../../lib/theme'
import { CardArt } from '../../ui/CardArt'
import { Title } from '../../ui/Title'

/** One card per shop: the design they chose, the money on it, and their points. */
export default function Cards() {
  const c = useColors()
  const me = useMe()
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Mes cartes" />
      <ScrollView contentContainerStyle={styles.body}>
        {(me.isPending || me.error) && <Text style={[styles.small, { color: c.muted }]}>{me.error?.message ?? 'Chargement…'}</Text>}
        {me.data?.shops.map((shop) => (
          <View key={shop.customerId}>
            <View style={shop.cardNumber ? undefined : styles.none}>
              <CardArt design={shop.design} width={324} />
              <Text style={[styles.onCard, styles.shop, { color: cardOf(shop.design).ink }]}>{shop.businessName}</Text>
              <Text style={[styles.onCard, styles.holder, { color: cardOf(shop.design).ink }]}>{shop.fullName}</Text>
            </View>
            <View style={styles.line}>
              <Text style={[styles.balance, { color: c.text }]}>{shop.cardNumber ? formatHtg(shop.balanceCents ?? 0) : 'Pas encore de carte'}</Text>
              <Text style={[styles.points, { color: c.muted }]}>{plural(shop.points, 'pwen').replace(/s$/, '')}</Text>
            </View>
            {shop.cardStatus === 'blocked' && (
              <Text style={[styles.small, { color: c.danger }]}>Cette carte est bloquée : parlez-en au magasin.</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { alignItems: 'center', gap: 22, paddingVertical: 14, paddingBottom: 40 },
  none: { opacity: 0.45 },
  onCard: { position: 'absolute', left: 20 },
  shop: { top: 16, fontFamily: font.display, fontSize: 20 },
  holder: { bottom: 16, fontFamily: font.medium, fontSize: 15 },
  line: { width: 324, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 10, paddingHorizontal: 4 },
  balance: { fontFamily: font.display, fontSize: 21 },
  points: { fontFamily: font.medium, fontSize: 15.2 },
  small: { fontFamily: font.text, fontSize: 15, paddingHorizontal: 4 },
})
