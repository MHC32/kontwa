import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { POINT_CENTS } from '../../../../shared/basket'
import { formatHtg } from '../../../../shared/money'
import { ApiError } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { useNfc, useTaps } from '../../lib/hardware'
import { type Holder, readHolder, usePay } from '../../lib/pay'
import { PIN_LENGTH, press } from '../../lib/pin'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { CodeScanner } from '../../ui/CodeScanner'
import { Halo } from '../../ui/Halo'
import { PinPad } from '../../ui/PinPad'
import { Title } from '../../ui/Title'
import { Wave } from '../../ui/Wave'

const STATE = { on: 'Prêt à lire', off: 'NFC éteint : touchez pour l’allumer', none: 'Pas de NFC sur ce téléphone' }

/** The till waits for a card, or for the customer's phone. `pour=points`: only their points are asked for. */
export default function Tap() {
  const c = useColors()
  const forPoints = useLocalSearchParams<{ pour?: string }>().pour === 'points'
  const session = useSession().shift?.token
  const { buyer, setBuyer } = useBasket()
  const { left, used, method, spendable, send, pending } = usePay()
  const nfc = useNfc()
  const [error, setError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [asked, setAsked] = useState<Holder | null>(null) // kept while the customer types the PIN
  const [pin, setPin] = useState('')
  const [reading, setReading] = useState(false)
  const busy = useRef(false) // a card trembling on the phone is read several times

  /** Points first when the customer wants them, the card for the rest. */
  const settle = (who: Holder, typed?: string) => {
    const wants = forPoints || who.usePoints
    const points = wants ? spendable(who.customerPoints) : used
    const rest = left + (used - points) * POINT_CENTS
    const customer = { id: who.customerId, name: who.holderName, points: who.customerPoints, token: who.token }
    // Someone's points already on this bill stay theirs, even when a friend's card pays the rest.
    const payer = !wants && used > 0 && buyer ? buyer.id : who.customerId
    if (forPoints && points === 0) return setError(`${who.holderName} n’a pas encore de points à dépenser.`)
    const card = method('store_card')
    if (rest > 0 && (forPoints || who.id === null || !card)) {
      // Not everything is paid: back to the choice, with what is left.
      setBuyer(customer, points)
      if (forPoints || points > 0) return router.back()
      return setError(`${who.holderName} n’a pas encore de carte dans ce magasin.`)
    }
    const payments = rest > 0 && card ? [{ methodId: card.id, amountCents: rest, cardToken: who.token, ...(typed && { pin: typed }) }] : []
    send(
      payments,
      (refused) => {
        setPin('')
        const code = refused instanceof ApiError ? refused.code : ''
        // The API decides when a PIN is needed. Any other refusal starts again from the card.
        setAsked(code === 'card_pin_required' || code === 'card_pin_invalid' ? who : null)
        setError(code === 'card_pin_required' ? null : refused.message)
      },
      { customerId: payer, points, customerToken: payer === who.customerId ? who.token : buyer?.token },
    )
  }
  const read = async (value: string) => {
    if (busy.current || pending || !session) return
    busy.current = true
    setReading(true)
    setError(null)
    setScanning(false)
    try {
      settle(await readHolder(value, session))
    } catch (failed) {
      setError((failed as Error).message)
    } finally {
      busy.current = false
      setReading(false)
    }
  }
  // Always the last `read`: the listener is put once, the bill may change.
  const latest = useRef(read)
  latest.current = read
  const onTap = useCallback((tap: { kind: string; value: string | null }) => {
    if (tap.value) latest.current(tap.value)
    else setError(tap.kind === 'moved' ? 'Retirée trop vite. Posez-la de nouveau, sans bouger.' : 'Ce n’est pas une carte Kontwa.')
  }, [])
  useTaps(!asked && !scanning && !pending, onTap)

  if (scanning) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
        <Title text="Le code du client" onBack={() => setScanning(false)} />
        <View style={styles.camera}>
          <CodeScanner qrOnly onCode={read} hint="Dans son app, « Payer », puis « QR code »" />
        </View>
      </SafeAreaView>
    )
  }
  if (asked) {
    const onKey = (key: Parameters<typeof press>[1]) => {
      const next = press(pin, key)
      setPin(next)
      if (next.length === PIN_LENGTH && pin.length < PIN_LENGTH) settle(asked, next)
    }
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
        <Title text="Le PIN de la carte" onBack={() => setAsked(null)} />
        <Text style={[styles.pinTotal, { color: c.text }]}>{formatHtg(left)}</Text>
        <PinPad
          typed={pin}
          onKey={onKey}
          disabled={pending}
          hint={
            <Text accessibilityRole="alert" style={[styles.pinHint, { color: error ? c.danger : c.muted }]}>
              {pending ? 'Paiement en cours…' : (error ?? `${asked.holderName}, tapez votre PIN. Le vendeur ne regarde pas.`)}
            </Text>
          }
        />
      </SafeAreaView>
    )
  }
  const working = reading || pending
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.screen}>
        <View style={styles.tap}>
          <Text style={[styles.small, { color: c.muted }]}>{forPoints ? 'Points' : 'Carte Kontwa'}</Text>
          <Text style={[styles.total, { color: c.text }]} accessibilityLabel={`À payer : ${formatHtg(left)}`}>
            {formatHtg(left)}
          </Text>
          <Wave />
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            {working ? 'Un instant…' : 'Posez la carte ici'}
          </Text>
          {error ? (
            <Text accessibilityRole="alert" style={[styles.lead, { color: c.danger }]}>
              {error}
            </Text>
          ) : (
            <Text style={[styles.lead, { color: c.muted }]}>Derrière le téléphone, au milieu. Le client n’a rien à taper.</Text>
          )}
          <Pressable
            disabled={nfc !== 'off'}
            onPress={() => Linking.sendIntent('android.settings.NFC_SETTINGS')}
            style={[styles.state, { backgroundColor: c.surface }]}
          >
            <View style={[styles.dot, { backgroundColor: nfc === 'on' ? '#3fb27f' : c.danger }]} />
            <Text style={[styles.stateText, { color: c.text }]}>{STATE[nfc]}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setScanning(true)} style={styles.qr}>
            <Text style={[styles.qrText, { color: c.strong }]}>Le client montre un QR code</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={[styles.line, { borderColor: c.line }]}>
          <Text style={[styles.lineText, { color: c.text }]}>Changer de paiement</Text>
        </Pressable>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  tap: { flex: 1, alignItems: 'center', paddingTop: 30, paddingHorizontal: 22 },
  small: { fontFamily: font.text, fontSize: 16 },
  total: { fontFamily: font.display, fontSize: 40, lineHeight: 44, letterSpacing: -0.6 },
  title: { fontFamily: font.display, fontSize: 24, marginTop: 8, marginBottom: 6, letterSpacing: -0.36 },
  lead: { fontFamily: font.text, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 260 },
  state: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 15,
    borderRadius: 16,
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  stateText: { fontFamily: font.medium, fontSize: 14.7 },
  qr: { marginTop: 6, padding: 10 },
  qrText: { fontFamily: font.medium, fontSize: 15 },
  line: { marginHorizontal: 18, marginBottom: 22, height: 56, borderRadius: 19, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  lineText: { fontFamily: font.bold, fontSize: 16 },
  camera: { flex: 1, margin: 18, borderRadius: 28, overflow: 'hidden' },
  pinTotal: { fontFamily: font.display, fontSize: 40, textAlign: 'center', marginTop: 20 },
  pinHint: { fontFamily: font.text, fontSize: 16, textAlign: 'center', minHeight: 46, paddingHorizontal: 26 },
})
