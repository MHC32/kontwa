import { useMutation } from '@tanstack/react-query'
import { CameraView } from 'expo-camera'
import { router } from 'expo-router'
import { useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { totals } from '../../../../shared/basket'
import { formatHtg, plural } from '../../../../shared/money'
import { isOffline, onOffline } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { useRights } from '../../lib/drawer'
import { MAX_CODE, NO_NETWORK, spaced } from '../../lib/new-item'
import { readHolder } from '../../lib/pay'
import { isPayCode } from '../../lib/pay-code'
import { useSession } from '../../lib/session'
import { asksFirst, findProducts } from '../../lib/shelf'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { CodeScanner } from '../../ui/CodeScanner'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/** One item after the other into the basket. A customer's code says who is buying instead. */
export default function Scan() {
  const c = useColors()
  const { till, shift } = useSession()
  const token = shift?.token
  const storeId = till?.storeId
  const { lines, add, setBuyer } = useBasket()
  const mayCreate = useRights().data?.rights.includes('items') ?? false
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null)
  const [unknown, setUnknown] = useState<string | null>(null)
  const read = useMutation({
    mutationFn: async (code: string) => {
      if (isPayCode(code)) {
        const who = await readHolder(code, token!)
        setBuyer({ id: who.customerId, name: who.holderName, points: who.customerPoints, token: who.token })
        return { text: `Client : ${who.holderName}` }
      }
      const products = await findProducts(storeId!, token, code, null, 5)
      // The search also looks into names: only the very code printed on the item counts here.
      const item = products.find((p) => p.barcode === code)
      if (!item && mayCreate && code.length <= MAX_CODE) {
        setUnknown(code)
        return null
      }
      if (!item) return { text: `Aucun article avec le code ${code}`, bad: true }
      if (asksFirst(item)) return { text: `${item.name} : à vendre depuis le back-office pour l’instant`, bad: true }
      add(item)
      return { text: `${item.name}, ${formatHtg(item.priceCents ?? 0)}` }
    },
    onSuccess: setSaid,
    onError: (error) => setSaid({ text: error.message, bad: true }),
  })
  if (unknown) return <UnknownCode code={unknown} onAgain={() => setUnknown(null)} />

  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Scanner" />
      <View style={styles.camera}>
        <CodeScanner onCode={(code) => read.mutate(code)} paused={read.isPending} hint="Le code-barres d’un article, ou le code du client" />
      </View>
      <View style={styles.foot}>
        <Text accessibilityRole="alert" style={[styles.said, { color: said?.bad ? c.danger : c.text }]}>
          {said?.text ?? 'Les articles s’ajoutent au panier.'}
        </Text>
        <Button
          label={count ? `${plural(count, 'article')}, ${formatHtg(totals({ lines, discounts: [] }).total)}` : 'Terminer'}
          onPress={() => router.back()}
        />
      </View>
    </SafeAreaView>
  )
}

/** The four corners of the prototype's `.k-frame`, 38 px each. */
const CORNERS = [
  { top: 0, left: 0, borderTopWidth: 3.5, borderLeftWidth: 3.5, borderTopLeftRadius: 18 },
  { top: 0, right: 0, borderTopWidth: 3.5, borderRightWidth: 3.5, borderTopRightRadius: 18 },
  { bottom: 0, left: 0, borderBottomWidth: 3.5, borderLeftWidth: 3.5, borderBottomLeftRadius: 18 },
  { bottom: 0, right: 0, borderBottomWidth: 3.5, borderRightWidth: 3.5, borderBottomRightRadius: 18 },
] as const
const CAMERA = 296 // the prototype's 330 px, less its 34 px status bar

/**
 * Screen 36. The code is in no item of the shop, for someone allowed to make one. The camera still shows the goods; it
 * reads nothing until "Scanner encore". Without network the item cannot be made, and it is said here already.
 */
function UnknownCode({ code, onAgain }: { code: string; onAgain: () => void }) {
  const c = useColors()
  const offline = useSyncExternalStore(onOffline, isOffline) // the scan has just asked the API; it follows the next answers
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.dark}>
        <CameraView style={StyleSheet.absoluteFill} facing="back" />
        <SafeAreaView edges={['top']}>
          <View style={styles.view}>
            <View style={styles.frame} pointerEvents="none">
              {CORNERS.map((corner) => (
                <View key={Object.keys(corner).join()} style={[styles.corner, corner]} />
              ))}
            </View>
            <View style={styles.top}>
              <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Retour" style={[styles.round, styles.glass]}>
                <Icon name="back" color="#fff" />
              </Pressable>
              <Text style={styles.topTitle} accessibilityRole="header">
                Scanner
              </Text>
              <View style={styles.round} />
            </View>
          </View>
        </SafeAreaView>
      </View>
      <View style={[styles.card, { backgroundColor: c.bg }]}>
        <View style={[styles.warn, { backgroundColor: c.mango }]}>
          <Text style={[styles.warnText, { color: c.onMango }]}>?</Text>
        </View>
        <Text style={[styles.cardTitle, { color: c.text }]}>Ce code n'est dans aucun article</Text>
        <Text style={[styles.cardText, { color: c.muted }]}>
          Code-barres <Text style={[styles.code, { color: c.text }]}>{spaced(code)}</Text>.{' '}
          {offline ? NO_NETWORK : "Vous pouvez créer l'article tout de suite."}
        </Text>
      </View>
      <View style={styles.acts}>
        <View style={styles.pair}>
          <Pressable onPress={onAgain} accessibilityRole="button" style={[styles.act, { backgroundColor: c.surface }]}>
            <Icon name="scan" color={c.text} />
            <Text style={[styles.actText, { color: c.text }]}>Scanner encore</Text>
          </Pressable>
          <Pressable onPress={() => router.back()} accessibilityRole="button" style={[styles.act, { backgroundColor: c.surface }]}>
            <Icon name="search" color={c.text} />
            <Text style={[styles.actText, { color: c.text }]}>Chercher</Text>
          </Pressable>
        </View>
        {/* In place of the scanner, not on top of it: one camera open at a time. */}
        <Pressable
          onPress={() => router.replace(`/vendeur/nouvel-article?code=${encodeURIComponent(code)}`)}
          disabled={offline}
          accessibilityRole="button"
          accessibilityState={{ disabled: offline }}
          style={({ pressed }) => [
            styles.act,
            styles.next,
            { backgroundColor: c.mango, opacity: offline ? 0.45 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
          ]}
        >
          <Text style={[styles.nextText, { color: c.onMango }]}>Créer l'article</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  camera: { flex: 1, marginHorizontal: 18, marginTop: 12, borderRadius: 28, overflow: 'hidden' },
  foot: { padding: 18, gap: 14 },
  said: { fontFamily: font.medium, fontSize: 16, textAlign: 'center' },
  // Screen 36, from the prototype's `.k-cam.tall`, `.k-top`, `.k-card`, `.warn` and `.acts`.
  dark: { backgroundColor: '#14121f', overflow: 'hidden' },
  view: { height: CAMERA },
  // Centred on the whole dark area, status bar included: 17 px above the middle of what is under the bar.
  frame: { position: 'absolute', left: '50%', top: '50%', marginLeft: -115, marginTop: -87, width: 230, height: 140 },
  corner: { position: 'absolute', width: 38, height: 38, borderColor: '#fff' },
  top: { position: 'absolute', top: 10, left: 14, right: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  glass: { backgroundColor: '#ffffff26' },
  topTitle: { color: '#fff', fontFamily: font.display, fontSize: 16.8 },
  card: { marginTop: -26, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 20, paddingHorizontal: 18 },
  warn: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  warnText: { fontFamily: font.display, fontSize: 24 },
  cardTitle: { fontFamily: font.display, fontSize: 23.2, lineHeight: 33.6, letterSpacing: -0.35, marginTop: 12, marginBottom: 4 },
  cardText: { fontFamily: font.text, fontSize: 16, lineHeight: 23.2 },
  code: { fontFamily: font.bold, fontVariant: ['tabular-nums'] },
  acts: { position: 'absolute', left: 18, right: 18, bottom: 22, gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  act: { flex: 1, height: 52, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actText: { fontFamily: font.bold, fontSize: 16 },
  next: { flex: 0, height: 58 },
  nextText: { fontFamily: font.display, fontSize: 17.6 },
})
