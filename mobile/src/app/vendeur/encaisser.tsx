import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { cashDue, POINT_CENTS, quickCash } from '../../../../shared/basket'
import { formatAmount, formatHtg, formatWhole, plural } from '../../../../shared/money'
import { useBasket } from '../../lib/basket'
import { usePay } from '../../lib/pay'
import { useSession } from '../../lib/session'
import { type Colors, font, useColors } from '../../lib/theme'
import { Awning } from '../../ui/Awning'
import { Icon, type IconName } from '../../ui/Icon'

// The four ways to pay, in the prototype's order.
const WAYS: Array<{ kind: string; name: string; hint: string; icon: IconName }> = [
  { kind: 'cash', name: 'Espèces', hint: 'Monnaie calculée', icon: 'cash' },
  { kind: 'mobile', name: 'MonCash', hint: 'Le client confirme', icon: 'phone' },
  { kind: 'store_card', name: 'Carte Kontwa', hint: 'Posée sur le téléphone', icon: 'nfc' },
  { kind: 'points', name: 'Points', hint: 'Du client fidèle', icon: 'star' },
]

/** CSS color-mix: `share` of a, the rest of b, both #rrggbb. */
const mix = (a: string, b: string, share: number) =>
  `#${[1, 3, 5]
    .map((i) => Math.round(Number.parseInt(a.slice(i, i + 2), 16) * share + Number.parseInt(b.slice(i, i + 2), 16) * (1 - share)))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')}`

/** A note as the customer says it: "1 000", or "497,50" when there are cents. */
const note = (cents: number) => (cents % 100 ? formatAmount(cents) : formatWhole(cents))

/** What is due, how the customer pays, and the change. The API recounts everything before it writes the ticket. */
export default function Checkout() {
  const c = useColors()
  const { shift } = useSession()
  const { lines, done, buyer, setBuyer, parts } = useBasket()
  const { left, used, method, spendable, send, pending } = usePay()
  const [way, setWay] = useState('cash')
  const [given, setGiven] = useState<number | null>(null)

  const cash = method('cash')
  const due = way === 'cash' && cash ? cashDue(left, cash) : left
  const notes = quickCash(due)
  const tendered = given !== null && notes.includes(given) ? given : (notes[0] ?? due)
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  const ready = (kind: string) => !!method(kind)
  // A MonCash request still waiting for the customer: its screen, not a second request.
  const asking = parts.find((p) => p.kind === 'mobile' && p.status === 'pending')

  useEffect(() => {
    if (lines.length === 0 && !done) router.back()
  }, [lines.length, done])
  if (!shift) return null

  const refused = (error: Error) => Alert.alert('Vente non enregistrée', error.message)
  const validate = () => {
    if (asking?.kind === 'mobile') return router.push(`/vendeur/moncash?demande=${asking.intentId}`)
    if (left === 0) return send([], refused) // the points, or MonCash, pay it all
    if (way === 'mobile') return router.push('/vendeur/moncash')
    if (way === 'store_card') return router.push('/vendeur/carte')
    if (way === 'cash') return cash && send([{ methodId: cash.id, tenderedCents: tendered }], refused)
    if (!buyer) return router.push('/vendeur/carte?pour=points')
    const points = spendable(buyer.points)
    if (points === 0) return Alert.alert('Points', `${buyer.name} n’a pas encore de points à dépenser.`)
    if (left === points * POINT_CENTS) return send([], refused, { customerId: buyer.id, points, customerToken: buyer.token })
    setBuyer(buyer, points) // the rest in cash, or with the card
    setWay('cash')
  }
  const hint = (kind: string, usual: string) => (kind === 'points' && buyer ? `${formatWhole(buyer.points * POINT_CENTS)} disponibles` : usual)
  const cta = asking
    ? 'Voir la demande MonCash'
    : left === 0 || way === 'cash'
      ? 'Valider la vente'
      : ({ store_card: 'Attendre la carte', mobile: 'Envoyer la demande MonCash' }[way] ?? 'Payer avec les points')

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.title}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={[styles.round, { backgroundColor: c.surface }]}
        >
          <Icon name="back" color={c.text} />
        </Pressable>
        <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
          Encaisser
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={[styles.total, { backgroundColor: c.wall }]}>
          <View style={styles.awning}>
            <Awning height={20} />
          </View>
          <Text style={[styles.totalSmall, { color: c.onWall }]}>À payer</Text>
          <Text style={[styles.totalBig, { color: c.onWall }]} accessibilityLabel={`À payer : ${formatHtg(due)}`}>
            {formatHtg(due)}
          </Text>
          <Text style={[styles.totalLine, { color: c.onWall }]}>
            {plural(count, 'article')}, {shift.seller.fullName.trim().split(/\s+/)[0]}
            {buyer && `, pour ${buyer.name}`}
            {used > 0 && `\n${formatWhole(used * POINT_CENTS)} déjà payés en points`}
          </Text>
        </View>

        <View style={styles.how}>
          {WAYS.map((w) => (
            <Way
              key={w.kind}
              way={{ ...w, hint: hint(w.kind, w.hint) }}
              on={way === w.kind}
              ready={ready(w.kind)}
              onPress={() => setWay(w.kind)}
              c={c}
            />
          ))}
        </View>

        {way === 'cash' && left > 0 && (
          <>
            <View style={styles.cash}>
              <Text style={[styles.cashTitle, { color: c.text }]}>Le client donne</Text>
              <View style={styles.notes}>
                {notes.map((v) => {
                  const on = v === tendered
                  return (
                    <Pressable
                      key={v}
                      onPress={() => setGiven(v)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={formatHtg(v)}
                      style={[styles.note, { backgroundColor: on ? c.strong : c.surface }]}
                    >
                      <Text style={[styles.noteText, { color: on ? c.onStrong : c.text }]}>{note(v)}</Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>

            <View style={[styles.back, { backgroundColor: c.tint }]}>
              <Text style={[styles.backLabel, { color: c.onTint }]}>À rendre</Text>
              <Text style={[styles.backSum, { color: c.onTint }]}>{formatHtg(tendered - due)}</Text>
            </View>
          </>
        )}
        {/* Not drawn on screen 4: the way to screen 19, as quiet as the QR code link of screen 5. */}
        {left > 0 && !asking && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/vendeur/plusieurs')} style={styles.split}>
            <Text style={[styles.splitText, { color: c.strong }]}>Payer en plusieurs fois</Text>
          </Pressable>
        )}
      </ScrollView>

      <Pressable
        onPress={validate}
        disabled={!cash || pending}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.cta,
          { backgroundColor: c.mango, opacity: !cash || pending ? 0.6 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        ]}
      >
        <Text style={[styles.ctaText, { color: c.onMango }]}>{pending ? 'Enregistrement…' : cta}</Text>
      </Pressable>
    </SafeAreaView>
  )
}

type WayProps = { way: (typeof WAYS)[number]; on: boolean; ready: boolean; onPress: () => void; c: Colors }

function Way({ way, on, ready, onPress, c }: WayProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!ready}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: !ready }}
      accessibilityLabel={`${way.name}${ready ? '' : ', pas proposé dans ce magasin'}`}
      style={[
        styles.way,
        { backgroundColor: on ? mix(c.wall, c.surface, 0.45) : c.surface, borderColor: on ? c.strong : 'transparent', opacity: ready ? 1 : 0.55 },
      ]}
    >
      <Icon name={way.icon} color={c.text} />
      <View>
        <Text style={[styles.wayName, { color: c.text }]}>{way.name}</Text>
        <Text style={[styles.wayHint, { color: c.muted }]}>{ready ? way.hint : 'Pas proposé ici'}</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 4 },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  heading: { fontFamily: font.display, fontSize: 22.4, letterSpacing: -0.34 },
  body: { paddingBottom: 110 },
  total: { marginHorizontal: 18, marginTop: 12, borderRadius: 28, paddingTop: 34, paddingHorizontal: 22, paddingBottom: 20, overflow: 'hidden' },
  awning: { position: 'absolute', top: 0, left: 0, right: 0 },
  totalSmall: { fontFamily: font.text, fontSize: 15.2 },
  totalBig: { fontFamily: font.display, fontSize: 43.2, lineHeight: 45, letterSpacing: -0.65, marginTop: 4 },
  totalLine: { fontFamily: font.text, fontSize: 14.7, marginTop: 8, opacity: 0.85 },
  how: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 18, paddingTop: 16 },
  way: { width: '48.5%', flexGrow: 1, minHeight: 76, borderRadius: 20, paddingVertical: 13, paddingHorizontal: 14, borderWidth: 2, gap: 6 },
  wayName: { fontFamily: font.bold, fontSize: 16, lineHeight: 23 },
  wayHint: { fontFamily: font.text, fontSize: 13.1, lineHeight: 23 },
  split: { alignSelf: 'center', marginTop: 6, padding: 10 },
  splitText: { fontFamily: font.medium, fontSize: 15 },
  cash: { paddingHorizontal: 18, paddingTop: 16 },
  cashTitle: { fontFamily: font.bold, fontSize: 15.2 },
  notes: { flexDirection: 'row', gap: 8, marginTop: 9 },
  note: { flex: 1, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  noteText: { fontFamily: font.bold, fontSize: 15.2 },
  back: {
    marginHorizontal: 18,
    marginTop: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backLabel: { fontFamily: font.medium, fontSize: 16 },
  backSum: { fontFamily: font.display, fontSize: 21.6 },
  cta: { position: 'absolute', left: 18, right: 18, bottom: 22, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: font.display, fontSize: 18.4 },
})
