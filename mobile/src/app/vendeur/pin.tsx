import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError, api } from '../../lib/api'
import { PIN_LENGTH, press } from '../../lib/pin'
import { type Seller, useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Awning } from '../../ui/Awning'
import { Button } from '../../ui/Button'
import { PinPad } from '../../ui/PinPad'
import { ShopLogo } from '../../ui/ShopLogo'

/** The shop's door: its awning and logo, then four digits. The API counts wrong PINs per till and locks it after too many. */
export default function Pin() {
  const c = useColors()
  const { till, start, install } = useSession()
  const [typed, setTyped] = useState('')
  const signIn = useMutation({
    mutationFn: (pin: string) => api<{ token: string; employee: Seller }>('/auth/pin', { method: 'POST', body: { device: till!.device, pin } }),
    onSuccess: ({ token, employee }) => {
      start({ token, seller: employee })
      router.replace('/vendeur')
    },
    onSettled: () => setTyped(''),
  })
  if (!till) return null
  // The manager removed or blocked this phone in the back-office: only a new install opens it again.
  const lost = signIn.error instanceof ApiError && (signIn.error.code === 'device_unknown' || signIn.error.code === 'device_blocked')

  const onKey = (key: Parameters<typeof press>[1]) => {
    const next = press(typed, key)
    setTyped(next)
    if (next.length === PIN_LENGTH && typed.length < PIN_LENGTH) signIn.mutate(next)
  }
  const reinstall = async () => {
    await install(null)
    router.replace('/vendeur/installer')
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]} edges={['bottom']}>
      <Awning height={42} />
      <View style={styles.shop}>
        <ShopLogo name={till.name} logoId={till.logoId} />
        <Text style={[styles.name, { color: c.text }]}>{till.name}</Text>
        {till.address && <Text style={[styles.address, { color: c.muted }]}>{till.address}</Text>}
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: signIn.error ? c.danger : c.muted }]}>
        {signIn.error ? signIn.error.message : signIn.isPending ? 'Un instant…' : 'Bonjou ! Tapez votre PIN.'}
      </Text>
      {lost ? (
        <View style={styles.lost}>
          <Button label="Installer la caisse à nouveau" onPress={reinstall} />
        </View>
      ) : (
        <PinPad typed={typed} onKey={onKey} disabled={signIn.isPending} />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  shop: { alignItems: 'center', paddingTop: 22, gap: 4 },
  name: { fontFamily: font.display, fontSize: 24, marginTop: 10 },
  address: { fontFamily: font.text, fontSize: 15 },
  hint: { fontFamily: font.text, fontSize: 16, textAlign: 'center', marginVertical: 22, minHeight: 22, paddingHorizontal: 24 },
  lost: { paddingHorizontal: 24 },
})
