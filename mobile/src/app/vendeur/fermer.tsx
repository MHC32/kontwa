import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { plural } from '../../../../shared/money'
import { ApiError } from '../../lib/api'
import { type ClosedDrawer, spoken, useDrawer, useDrawerChange } from '../../lib/drawer'
import { holdsTill, useSendWaiting } from '../../lib/offline'
import { font, useColors } from '../../lib/theme'
import { CashPad, CashTotal, Cta } from '../../ui/CashPad'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/** The seller counts the drawer blind: what it should hold is shown only once the count is sent. */
export default function CountDrawer() {
  const c = useColors()
  const queryClient = useQueryClient()
  // Kept once read: after a lost answer the drawer may be closed already, and the same count is sent again.
  const current = useDrawer().data?.shift
  const seen = useRef(current)
  if (current) seen.current = current
  const drawer = seen.current
  const [gourdes, setGourdes] = useState(0)
  const waiting = useSendWaiting()
  const close = useDrawerChange<{ countedCents: number }, ClosedDrawer>(`/shifts/${drawer?.id}/close`, 'shift')
  if (!drawer) return null

  const closed = () => router.replace(`/vendeur/caisse-fermee?id=${drawer.id}`)
  // The same count sent again after a lost answer is accepted: no id is needed.
  const send = async () => {
    // A sale sent after the close would count in no drawer, and this one would show a false gap.
    const left = waiting.pending ? await waiting.send() : 0
    if (left) return Alert.alert('Ventes à envoyer', `${holdsTill(left)} Fermez la caisse après : elles comptent dans ce tiroir.`)
    close.mutate(
      { countedCents: gourdes * 100 },
      {
        onSuccess: (done) => {
          queryClient.setQueryData(['drawer', 'closed', String(drawer.id)], done)
          closed()
        },
        // Closed already, with another count: its result is still the one to show.
        onError: (error) => error instanceof ApiError && error.code === 'shift_closed' && closed(),
      },
    )
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Fermer la caisse" />
      <ScrollView contentContainerStyle={styles.body}>
        <CashTotal
          label="Je compte dans le tiroir"
          gourdes={gourdes}
          line={`Depuis ${spoken(drawer.openedAt)}, ${plural(drawer.saleCount, 'vente')}`}
        />
        <View style={[styles.blind, { backgroundColor: c.surface }]}>
          <Icon name="cash" color={c.muted} />
          <Text style={[styles.blindText, { color: c.muted }]}>
            <Text style={[styles.bold, { color: c.text }]}>Comptez les billets et la monnaie.</Text> Le montant attendu s'affiche après, pour que le
            comptage reste juste.
          </Text>
        </View>
        <CashPad gourdes={gourdes} onChange={setGourdes} />
        {close.error && (
          <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
            {close.error.message}
          </Text>
        )}
      </ScrollView>
      <Cta label={close.isPending ? 'Enregistrement…' : 'Fermer et comparer'} onPress={send} disabled={close.isPending} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  blind: {
    marginHorizontal: 18,
    marginTop: 14,
    paddingVertical: 13,
    paddingHorizontal: 15,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 11,
    alignItems: 'center',
  },
  blindText: { flex: 1, fontFamily: font.text, fontSize: 14.7, lineHeight: 21 },
  bold: { fontFamily: font.bold },
  error: { fontFamily: font.text, fontSize: 15, textAlign: 'center', marginTop: 14, paddingHorizontal: 18 },
})
