import { router } from 'expo-router'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatWhole, plural } from '../../../../shared/money'
import { followShops, spendable, useCustomer, useMe } from '../../lib/customer'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { CardArt } from '../../ui/CardArt'
import { Halo } from '../../ui/Halo'
import { Icon } from '../../ui/Icon'
import { PillNav } from '../../ui/PillNav'

const number = (points: number) => formatWhole(points * 100).replace(/\s*HTG$/, '')

/** Their points everywhere, their cards in a fan, and paying one touch away. */
export default function CustomerHome() {
  const c = useColors()
  const { phone } = useCustomer()
  const me = useMe()
  const shops = me.data?.shops ?? []
  const first = shops[0] // the shop with the most points
  const name = first?.fullName.trim().split(/\s+/)[0] ?? ''
  const points = spendable(shops)
  const cards = shops.filter((s) => s.cardNumber).length
  // The first shop lies on top of the fan: drawn last.
  const fan = shops.slice(0, 3).reverse()

  const alerts = async () => {
    const on = await followShops(phone!.token, true)
    if (on) Alert.alert('Alertes', 'Ce téléphone vous dit chaque achat fait avec votre compte.')
    else Alert.alert('Alertes', 'Autorisez les notifications de Kontwa dans les réglages du téléphone.')
  }

  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          <View style={styles.me}>
            <View style={[styles.face, { backgroundColor: c.mango }]}>
              <Text style={[styles.initial, { color: c.muted }]}>{name.charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.who}>
              <Text style={[styles.hello, { color: c.text }]} accessibilityRole="header" numberOfLines={1}>
                {name ? `Bonjou, ${name}` : 'Bonjou'}
              </Text>
              <Text style={[styles.count, { color: c.muted }]}>
                {plural(shops.length, 'magasin')}, {plural(cards, 'carte')}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Alertes"
              onPress={alerts}
              style={[styles.round, { backgroundColor: c.surface }]}
            >
              <Icon name="bell" color={c.text} />
            </Pressable>
          </View>

          {me.error && !me.data ? (
            <View style={styles.trouble}>
              <Text accessibilityRole="alert" style={[styles.troubleText, { color: c.danger }]}>
                {me.error.message}
              </Text>
              <Button label="Réessayer" kind="plain" pending={me.isFetching} onPress={() => me.refetch()} />
              <Text style={[styles.count, { color: c.muted }]}>Vous pouvez payer même sans réseau.</Text>
            </View>
          ) : (
            <>
              <View style={styles.points}>
                <Text style={[styles.pointsSmall, { color: c.muted }]}>Mes points</Text>
                <View style={styles.pointsLine}>
                  <Text style={[styles.pointsBig, { color: c.text }]}>{number(points)}</Text>
                  <Text style={[styles.pwen, { color: c.muted }]}>pwen</Text>
                </View>
                <View style={[styles.gift, { backgroundColor: c.surface }]}>
                  <Icon name="gift" color={c.text} />
                  <Text style={[styles.giftText, { color: c.text }]}>{formatWhole(points * 100)} à dépenser</Text>
                </View>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Mes cartes" onPress={() => router.push('/client/cartes')} style={styles.fan}>
                {fan.map((shop, i) => (
                  <CardArt key={shop.customerId} design={shop.design} width={220} style={[styles.card, PLACES[i + 3 - fan.length]]} />
                ))}
                {first && (
                  <View style={[styles.label, { backgroundColor: c.surface }]}>
                    <Text style={[styles.labelText, { color: c.text }]} numberOfLines={1}>
                      {first.businessName}, {number(first.points)} pwen
                    </Text>
                  </View>
                )}
              </Pressable>
            </>
          )}

          <View style={styles.tiles}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/client/payer')}
              style={[styles.tile, styles.big, { backgroundColor: c.strong }]}
            >
              <Icon name="nfc" color={c.onStrong} />
              <View>
                <Text style={[styles.tileText, { color: c.onStrong }]}>Payer</Text>
                <Text style={[styles.tileSmall, { color: c.onStrong }]}>Approcher mon téléphone</Text>
              </View>
            </Pressable>
            <View style={styles.right}>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.replace('/client/achats')}
                style={[styles.tile, { backgroundColor: c.wall }]}
              >
                <Icon name="list" color={c.onWall} />
                <Text style={[styles.tileText, { color: c.onWall }]}>Mes achats</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => router.push('/client/cartes')} style={[styles.tile, { backgroundColor: c.tint }]}>
                <Icon name="card" color={c.onTint} />
                <Text style={[styles.tileText, { color: c.onTint }]}>Mes cartes</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
      <PillNav on="Accueil" />
    </View>
  )
}

// The prototype's fan, from the back to the front. The turn starts from a bottom corner, as when held in a hand.
const PLACES = [
  { top: 30, transform: [{ rotate: '-11deg' }], transformOrigin: 'bottom left' },
  { top: 24, transform: [{ rotate: '7deg' }], transformOrigin: 'bottom right' },
  { top: 42, transform: [{ rotate: '-1deg' }] },
]

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  me: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingHorizontal: 20, paddingBottom: 4 },
  face: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: font.display, fontSize: 18.4 },
  who: { flex: 1 },
  hello: { fontFamily: font.display, fontSize: 19.2, lineHeight: 21.1, letterSpacing: -0.29 },
  count: { fontFamily: font.text, fontSize: 14.4, lineHeight: 21 },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  points: { paddingTop: 14, paddingHorizontal: 22, alignItems: 'flex-start' },
  pointsSmall: { fontFamily: font.text, fontSize: 16, lineHeight: 23 },
  pointsLine: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 4 },
  pointsBig: { fontFamily: font.display, fontSize: 57.6, lineHeight: 58, letterSpacing: -0.86 },
  pwen: { fontFamily: font.medium, fontSize: 19.2 },
  gift: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 8, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14 },
  giftText: { fontFamily: font.medium, fontSize: 14.4 },
  fan: { height: 178, marginTop: 12, alignItems: 'center' },
  card: { position: 'absolute', boxShadow: '0 18px 30px -18px #1a1c38' },
  label: { position: 'absolute', bottom: -6, maxWidth: 300, paddingVertical: 5, paddingHorizontal: 12, borderRadius: 12 },
  labelText: { fontFamily: font.bold, fontSize: 13.6 },
  tiles: { flexDirection: 'row', gap: 10, paddingTop: 22, paddingHorizontal: 18 },
  right: { flex: 1, gap: 10 },
  tile: { minHeight: 78, borderRadius: 24, padding: 15, justifyContent: 'space-between' },
  big: { flex: 1.15 },
  tileText: { fontFamily: font.display, fontSize: 17.9 },
  tileSmall: { fontFamily: font.text, fontSize: 13.6, opacity: 0.85 },
  trouble: { padding: 22, gap: 12 },
  troubleText: { fontFamily: font.medium, fontSize: 16 },
})
