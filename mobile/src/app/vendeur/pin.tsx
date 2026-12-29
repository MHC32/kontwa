import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError, api } from '../../lib/api'
import type { Current } from '../../lib/drawer'
import { holdsTill, useWaiting } from '../../lib/offline'
import { PIN_LENGTH, press } from '../../lib/pin'
import { type Seller, useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Awning } from '../../ui/Awning'
import { Button } from '../../ui/Button'
import { PinPad } from '../../ui/PinPad'
import { ShopLogo } from '../../ui/ShopLogo'

type Clock = { open: { inAt: string } | null }
type SignedIn = { token: string; employee: Seller }

/** The first name only: the counter is not the place for a full name. */
const firstName = (seller: Seller) => seller.fullName.trim().split(/\s+/)[0]

/**
 * The shop's door: its awning and logo, then four digits. The API counts wrong PINs per till and locks it after too
 * many. "Pointer" first, and the same PIN notes an arrival or a departure instead of opening a sale.
 */
export default function Pin() {
  const c = useColors()
  const { till, start, install } = useSession()
  const [typed, setTyped] = useState('')
  const [clocking, setClocking] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const { pending } = useWaiting()

  const signIn = useMutation({
    mutationFn: async (pin: string) => {
      const me = await api<SignedIn>('/auth/pin', { method: 'POST', body: { device: till!.device, pin } })
      if (!clocking) return { me, clocked: null }
      // Whoever has a card open is leaving; anyone else is arriving.
      const { open } = await api<Clock>('/timecards/mine', { token: me.token })
      await api<Clock>(`/timecards/${open ? 'out' : 'in'}`, { method: 'POST', token: me.token })
      return { me, clocked: open ? ('out' as const) : ('in' as const) }
    },
    onSuccess: ({ me, clocked }) => {
      if (!clocked) {
        start({ token: me.token, seller: me.employee })
        router.replace('/vendeur')
        // A shop that asks for a drawer: it is opened before the first sale. Unknown, the sale itself will say so.
        api<Current>('/shifts/current', { token: me.token })
          .then((drawer) => drawer.required && !drawer.shift && router.push('/vendeur/ouvrir'))
          .catch(() => {})
        return
      }
      setClocking(false)
      setSaid(clocked === 'in' ? `Bonjou, ${firstName(me.employee)} ! Arrivée notée.` : `Orevwa, ${firstName(me.employee)} ! Départ noté.`)
    },
    onSettled: () => setTyped(''),
  })
  if (!till) return null
  // The manager removed or blocked this phone in the back-office: only a new install opens it again.
  const lost = signIn.error instanceof ApiError && (signIn.error.code === 'device_unknown' || signIn.error.code === 'device_blocked')

  const onKey = (key: Parameters<typeof press>[1]) => {
    const next = press(typed, key)
    setTyped(next)
    if (next.length > 0) setSaid(null)
    if (next.length === PIN_LENGTH && typed.length < PIN_LENGTH) signIn.mutate(next)
  }
  const reinstall = async () => {
    await install(null)
    router.replace('/vendeur/installer')
  }
  // Forgetting the shop is the manager's job: their password is asked again on the next screen.
  // Sales made without network leave with the next session: a phone that forgets the shop could never send them.
  const changeShop = () =>
    pending
      ? Alert.alert('Ventes à envoyer', `${holdsTill(pending)} Tapez votre PIN pour les envoyer, puis changez de magasin.`)
      : Alert.alert('Changer de magasin ?', `Ce téléphone oubliera ${till.name}. Le responsable devra installer la caisse à nouveau.`, [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Changer', style: 'destructive', onPress: reinstall },
        ])

  const hint = signIn.error
    ? signIn.error.message
    : signIn.isPending
      ? 'Un instant…'
      : (said ?? (clocking ? 'Tapez votre PIN pour pointer.' : 'Bonjou ! Tapez votre PIN.'))
  const where = [till.address, till.deviceName].filter(Boolean).join(', ')

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Awning height={42} />
      <View style={styles.shop}>
        <ShopLogo name={till.name} logoId={till.logoId} />
        <Text style={[styles.name, { color: c.text }]}>{till.name}</Text>
        {where !== '' && <Text style={[styles.where, { color: c.muted }]}>{where}</Text>}
      </View>
      {lost ? (
        <View style={styles.lost}>
          <Text style={[styles.hint, { color: c.danger }]}>{hint}</Text>
          <Button label="Installer la caisse à nouveau" onPress={reinstall} />
        </View>
      ) : (
        <PinPad
          typed={typed}
          onKey={onKey}
          disabled={signIn.isPending}
          clocking={clocking}
          onClock={() => {
            setClocking((on) => !on)
            setSaid(null)
            signIn.reset()
          }}
          hint={
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: signIn.error ? c.danger : c.muted }]}>
              {hint}
            </Text>
          }
        />
      )}
      <Pressable accessibilityRole="button" onPress={changeShop} style={styles.foot} hitSlop={12}>
        <Text style={[styles.footText, { color: c.strong }]}>Changer de magasin</Text>
      </Pressable>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  shop: { alignItems: 'center', paddingTop: 18, paddingBottom: 6 },
  name: { fontFamily: font.display, fontSize: 23.2, letterSpacing: -0.35, marginTop: 12 },
  where: { fontFamily: font.text, fontSize: 16, lineHeight: 23, marginTop: 2 },
  hint: { fontFamily: font.text, fontSize: 16, lineHeight: 23, textAlign: 'center', minHeight: 24, marginVertical: 16, paddingHorizontal: 24 },
  lost: { paddingHorizontal: 24, gap: 18, marginTop: 26 },
  foot: { marginTop: 'auto', marginBottom: 26, alignSelf: 'center' },
  footText: { fontFamily: font.bold, fontSize: 16 },
})
