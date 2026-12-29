import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError } from '../../lib/api'
import { type Drawer, useDrawerChange, useSendOnce } from '../../lib/drawer'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { CashPad, CashTotal, Cta } from '../../ui/CashPad'
import { ShopLogo } from '../../ui/ShopLogo'

/** Before the first sale: the seller counts the float put in the drawer. */
export default function OpenDrawer() {
  const c = useColors()
  const { till, shift } = useSession()
  const [gourdes, setGourdes] = useState(0)
  const idFor = useSendOnce()
  const open = useDrawerChange<{ clientId: string; floatCents: number }, Drawer>('/shifts', 'shift')
  if (!till || !shift) return null

  const send = () => {
    const floatCents = gourdes * 100
    open.mutate(
      { clientId: idFor(floatCents), floatCents },
      {
        onSuccess: () => router.dismissTo('/vendeur'),
        // Opened from another screen meanwhile: it is open, the sale can go on.
        onError: (error) => error instanceof ApiError && error.code === 'shift_already_open' && router.dismissTo('/vendeur'),
      },
    )
  }
  const who = [shift.seller.fullName.trim().split(/\s+/)[0], till.deviceName].filter(Boolean).join(', ')
  const failed = open.error && !(open.error instanceof ApiError && open.error.code === 'shift_already_open')

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.head}>
          <ShopLogo name={till.name} logoId={till.logoId} size={42} />
          <View style={styles.who}>
            <Text style={[styles.shop, { color: c.text }]} numberOfLines={1}>
              {till.name}
            </Text>
            <Text style={[styles.small, { color: c.muted }]} numberOfLines={1}>
              {who}
            </Text>
          </View>
        </View>
        <CashTotal label="Fond de caisse" gourdes={gourdes} line="L'argent du tiroir avant la première vente" />
        <CashPad gourdes={gourdes} onChange={setGourdes} quick={[0, 500, 1000, 2000]} />
        {failed && (
          <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
            {open.error.message}
          </Text>
        )}
      </ScrollView>
      <Cta label={open.isPending ? 'Enregistrement…' : 'Ouvrir la caisse'} onPress={send} disabled={open.isPending} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12 },
  who: { flex: 1 },
  shop: { fontFamily: font.display, fontSize: 17.3, lineHeight: 19 },
  small: { fontFamily: font.text, fontSize: 13.6 },
  error: { fontFamily: font.text, fontSize: 15, textAlign: 'center', marginTop: 14, paddingHorizontal: 18 },
})
