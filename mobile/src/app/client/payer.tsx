import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Circle } from 'react-native-svg'
import { formatWhole } from '../../../../shared/money'
import { useCustomer, useMe } from '../../lib/customer'
import { hardware, useNfc } from '../../lib/hardware'
import { payCode, shortCode, WINDOW_SECONDS, windowAt } from '../../lib/pay-code'
import { font, useColors } from '../../lib/theme'
import { Halo } from '../../ui/Halo'
import { Icon } from '../../ui/Icon'
import { PillNav } from '../../ui/PillNav'
import { QrCode } from '../../ui/QrCode'
import { Sun } from '../../ui/Sun'
import { Title } from '../../ui/Title'

const R = 111
const AROUND = 2 * Math.PI * R

/** The phone as a card: held against the till, or shown as a QR code. Works without a network. */
export default function Pay() {
  const c = useColors()
  const phone = useCustomer().phone!
  const shops = useMe().data?.shops
  const nfc = useNfc()
  const [canBeCard] = useState(() => hardware?.canBeCard() ?? false)
  const [way, setWay] = useState<'nfc' | 'qr'>(canBeCard ? 'nfc' : 'qr')
  const [usePoints, setUsePoints] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const [readAt, setReadAt] = useState(0) // the window of the code a till has just read

  const time = now + phone.lag
  const window = windowAt(time)
  const left = WINDOW_SECONDS - (Math.floor(time / 1000) % WINDOW_SECONDS)
  const code = payCode(phone, window, usePoints)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  useEffect(() => {
    hardware?.beCard(way === 'nfc' ? code : null)
  }, [way, code])
  // Away from this screen, the phone answers nobody.
  useEffect(() => () => hardware?.beCard(null), [])
  useEffect(() => {
    const listener = hardware?.addListener('onRead', () => {
      Vibration.vibrate(60)
      setReadAt(windowAt(Date.now() + phone.lag))
    })
    return () => listener?.remove()
  }, [phone.lag])

  // In one shop only, and which one is not known before the till reads the phone.
  const most = Math.max(0, ...(shops ?? []).map((s) => s.points))
  const say = way === 'qr' ? 'Montrez ce code au vendeur, il le scanne.' : 'Approchez le dos du téléphone de la caisse.'

  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.screen}>
        <Title text="Payer" onBack={() => router.replace('/client')} />
        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          <View style={[styles.seg, { backgroundColor: c.surface }]}>
            {(['nfc', 'qr'] as const).map((w) => {
              const on = w === way
              return (
                <Pressable
                  key={w}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: w === 'nfc' && !canBeCard }}
                  disabled={w === 'nfc' && !canBeCard}
                  onPress={() => setWay(w)}
                  style={[styles.segButton, on && { backgroundColor: c.strong }, w === 'nfc' && !canBeCard && styles.off]}
                >
                  <Icon name={w} color={on ? c.onStrong : c.muted} />
                  <Text style={[styles.segText, { color: on ? c.onStrong : c.muted }]}>{w === 'nfc' ? 'NFC' : 'QR code'}</Text>
                </Pressable>
              )
            })}
          </View>

          <View style={styles.ring}>
            <Svg width={236} height={236} style={styles.turned}>
              <Circle cx={118} cy={118} r={R} fill="none" stroke={c.line} strokeWidth={7} />
              <Circle
                cx={118}
                cy={118}
                r={R}
                fill="none"
                stroke={c.strong}
                strokeWidth={7}
                strokeLinecap="round"
                strokeDasharray={[AROUND, AROUND]}
                strokeDashoffset={AROUND * (1 - left / WINDOW_SECONDS)}
              />
            </Svg>
            {way === 'qr' ? (
              <View style={styles.qr}>
                <QrCode text={code} size={140} label="Code à montrer au vendeur" />
              </View>
            ) : (
              <>
                <View style={[styles.phone, { backgroundColor: c.slot }]}>
                  <View style={styles.speaker} />
                  <Sun size={50} color={c.mango} spin />
                </View>
                <View style={styles.waves}>
                  <View style={[styles.waveSmall, { borderColor: c.strong }]} />
                  <View style={[styles.waveBig, { borderColor: c.strong }]} />
                </View>
              </>
            )}
          </View>
          <Text style={[styles.code, { color: c.text }]}>{shortCode(code)}</Text>
          {readAt === window ? (
            <Text accessibilityRole="alert" style={[styles.say, styles.read, { color: c.text }]}>
              Code lu. Le vendeur termine la vente.
            </Text>
          ) : way === 'nfc' && nfc === 'off' ? (
            <Text
              accessibilityRole="button"
              onPress={() => Linking.sendIntent('android.settings.NFC_SETTINGS')}
              style={[styles.say, styles.read, { color: c.danger }]}
            >
              Le NFC est éteint. Touchez ici pour l’allumer.
            </Text>
          ) : (
            <Text style={[styles.say, { color: c.muted }]}>
              {say} Nouveau code dans <Text style={styles.sec}>{left}</Text> s.
            </Text>
          )}

          <View style={[styles.use, { backgroundColor: c.surface }]}>
            <View style={[styles.face, { backgroundColor: c.mango }]}>
              <Icon name="star" color={c.muted} />
            </View>
            <View style={styles.useText}>
              <Text style={[styles.useTitle, { color: c.text }]}>Utiliser mes points</Text>
              <Text style={[styles.useSmall, { color: c.muted }]}>
                {shops ? `Jusqu’à ${formatWhole(most * 100)} sur cet achat` : 'Vos points dans ce magasin'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="Utiliser mes points"
              accessibilityState={{ checked: usePoints }}
              hitSlop={10}
              onPress={() => setUsePoints(!usePoints)}
              style={[styles.switch, { backgroundColor: usePoints ? c.strong : c.line }]}
            >
              <View style={[styles.knob, usePoints ? styles.knobOn : styles.knobOff]} />
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
      <PillNav on="Payer" />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { alignItems: 'center', paddingBottom: 110 },
  seg: { flexDirection: 'row', marginTop: 14, marginHorizontal: 20, padding: 5, borderRadius: 18 },
  segButton: { flex: 1, height: 42, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  segText: { fontFamily: font.bold, fontSize: 16 },
  off: { opacity: 0.45 },
  ring: { width: 236, height: 236, marginTop: 24, alignItems: 'center', justifyContent: 'center' },
  turned: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  phone: {
    width: 104,
    height: 160,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 18px 28px -16px #1a1c38',
  },
  speaker: { position: 'absolute', top: 9, width: 30, height: 5, borderRadius: 3, backgroundColor: '#ffffff40' },
  waves: { position: 'absolute', right: 22, top: 88, flexDirection: 'row', gap: 3 },
  waveSmall: { width: 12, height: 30, borderWidth: 3, borderLeftWidth: 0, borderTopRightRadius: 12, borderBottomRightRadius: 12, opacity: 0.6 },
  waveBig: {
    width: 12,
    height: 42,
    marginTop: -6,
    borderWidth: 3,
    borderLeftWidth: 0,
    borderTopRightRadius: 12,
    borderBottomRightRadius: 12,
  },
  qr: { width: 160, height: 160, padding: 10, borderRadius: 18, backgroundColor: '#fff' },
  code: { fontFamily: font.monoBold, fontSize: 24, letterSpacing: 2.9, marginTop: 12 },
  say: { fontFamily: font.text, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 280, minHeight: 46, marginTop: 6 },
  read: { fontFamily: font.medium },
  sec: { fontFamily: font.bold },
  use: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 14,
    marginHorizontal: 20,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  face: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  useText: { flex: 1 },
  useTitle: { fontFamily: font.bold, fontSize: 16 },
  useSmall: { fontFamily: font.text, fontSize: 13.8 },
  switch: { width: 52, height: 32, borderRadius: 16 },
  knob: { position: 'absolute', top: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff' },
  knobOn: { right: 4 },
  knobOff: { right: 24 },
})
