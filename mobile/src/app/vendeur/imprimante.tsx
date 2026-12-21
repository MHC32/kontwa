import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatAmount } from '../../../../shared/money'
import { choosePrinter, pairedPrinters, printPaper, usePrinter } from '../../lib/printer'
import { paperLines } from '../../lib/receipt'
import type { SavedPrinter } from '../../lib/saved'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/** Which printer this till uses. Pairing is done in Android's own settings, once; here one is chosen and tried. */
export default function PrinterScreen() {
  const c = useColors()
  const { till, shift } = useSession()
  const { printer, connected } = usePrinter()
  const paired = useQuery({ queryKey: ['paired-printers'], queryFn: pairedPrinters, retry: false, gcTime: 0 })
  const choose = useMutation({ mutationFn: (chosen: SavedPrinter | null) => choosePrinter(chosen) })
  const test = useMutation({
    mutationFn: () => {
      const now = new Date().toISOString()
      const items = [{ lineId: 1, name: 'Essai : é è à ç ô', quantity: 1, lineTotalCents: 0 }]
      const sale = { id: 0, code: null, createdAt: now, totalCents: 0, changeCents: 0, items, payments: [] }
      const paper = paperLines(sale, till!.name, till!.address, shift!.seller.fullName.trim().split(/\s+/)[0] ?? '', 'L’imprimante est prête')
      return printPaper({ ...paper, total: formatAmount(0) }, till!.logoId)
    },
  })
  const { refetch } = paired
  useEffect(() => {
    // Back from Android's Bluetooth settings: the new printer is there.
    const back = AppState.addEventListener('change', (now) => now === 'active' && refetch())
    return () => back.remove()
  }, [refetch])
  const error = choose.error ?? test.error ?? paired.error
  const pick = (chosen: SavedPrinter | null) => {
    test.reset()
    choose.mutate(chosen)
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Imprimante" />
      <ScrollView contentContainerStyle={styles.body}>
        {printer && (
          <View style={[styles.card, { backgroundColor: c.surface }]}>
            <View style={styles.line}>
              <Icon name="printer" color={c.text} size={28} />
              <View style={styles.fill}>
                <Text style={[styles.name, { color: c.text }]}>{printer.name}</Text>
                <View style={styles.state}>
                  <View style={[styles.dot, { backgroundColor: connected ? '#3fb27f' : c.line }]} />
                  <Text style={[styles.small, { color: c.muted }]}>{connected ? 'Connectée' : 'Se connecte au prochain reçu'}</Text>
                </View>
              </View>
            </View>
            <Button label="Imprimer un essai" pending={test.isPending} onPress={() => test.mutate()} />
            <Button label="Ne plus l’utiliser" kind="plain" onPress={() => pick(null)} />
          </View>
        )}
        {error && (
          <Text accessibilityRole="alert" style={[styles.text, { color: c.danger }]}>
            {error.message}
          </Text>
        )}
        <Text style={[styles.head, { color: c.muted }]}>Appareils Bluetooth de ce téléphone</Text>
        {paired.data
          ?.filter((p) => p.address !== printer?.address)
          .map((p) => (
            <Pressable
              key={p.address}
              accessibilityRole="button"
              disabled={choose.isPending}
              onPress={() => pick(p)}
              style={[styles.card, styles.line, { backgroundColor: c.surface, opacity: choose.isPending ? 0.6 : 1 }]}
            >
              <Text style={[styles.name, styles.fill, { color: c.text }]}>{p.name}</Text>
              <Text style={[styles.small, { color: c.muted }]}>
                {choose.isPending && choose.variables?.address === p.address ? 'Connexion…' : 'Utiliser'}
              </Text>
            </Pressable>
          ))}
        <Text style={[styles.text, { color: c.muted }]}>
          Votre imprimante n’est pas dans la liste ? Allumez-la et associez-la dans les réglages Bluetooth du téléphone. Son code est souvent 0000 ou
          1234.
        </Text>
        <Button label="Ouvrir les réglages Bluetooth" kind="plain" onPress={() => Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS')} />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  body: { padding: 18, gap: 12 },
  card: { borderRadius: 24, padding: 16, gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: font.bold, fontSize: 17 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  small: { fontFamily: font.text, fontSize: 14.5 },
  text: { fontFamily: font.text, fontSize: 15.5, lineHeight: 22 },
  head: { fontFamily: font.medium, fontSize: 15.2, marginTop: 8 },
})
