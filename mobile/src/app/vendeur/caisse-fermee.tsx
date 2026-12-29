import { useMutation, useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatHtg } from '../../../../shared/money'
import { api } from '../../lib/api'
import { type ClosedDrawer, drawerSums } from '../../lib/drawer'
import { printPaper, usePrinter } from '../../lib/printer'
import { leaveShop } from '../../lib/push'
import { asText, drawerPaper, type Paper } from '../../lib/receipt'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Icon } from '../../ui/Icon'

/** The drawer is closed: what it should hold next to what was counted, the gap in colour, the report on paper. */
export default function ClosedDrawerScreen() {
  const c = useColors()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { till, shift, start } = useSession()
  const token = shift?.token
  const done = useQuery({
    queryKey: ['drawer', 'closed', id],
    queryFn: () => api<ClosedDrawer>(`/shifts/${id}`, { token }),
    enabled: !!token && !!id,
  }).data
  const { printer } = usePrinter()
  const print = useMutation({ mutationFn: (paper: Paper) => printPaper(paper, till?.logoId ?? null) })
  const firstName = shift?.seller.fullName.trim().split(/\s+/)[0] ?? ''
  const paper = done?.closedAt && till ? drawerPaper(done, till.name, till.address, firstName) : null

  // By itself, once, as a sale's receipt.
  const printed = useRef(false)
  useEffect(() => {
    if (!printer || !paper || printed.current) return
    printed.current = true
    print.mutate(paper)
  })
  if (!done || !paper || !token) return null

  const gap = done.gapCents ?? 0
  const reprint = () => (printer ? print.mutate(paper) : router.push('/vendeur/imprimante'))
  const whatsapp = () => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(asText(paper))}`)
  // The day of this seller is over: the next person types their own PIN.
  const finish = () => {
    leaveShop(token)
    start(null)
    router.replace('/vendeur/pin')
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.done}>
          {gap === 0 ? (
            <View style={styles.check}>
              <Icon name="check" color="#fff" size={34} weight={3} />
            </View>
          ) : (
            <View style={[styles.warn, { backgroundColor: c.mango }]}>
              <Text style={[styles.warnText, { color: c.muted }]}>!</Text>
            </View>
          )}
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            Caisse fermée
          </Text>
          <Text style={[styles.said, { color: c.muted }]}>
            {gap === 0 ? 'Caisse juste' : `${gap < 0 ? 'Il manque' : 'En trop :'} ${formatHtg(Math.abs(gap))}`}
          </Text>
          {printer && (
            <View style={styles.printer} accessibilityRole="alert">
              {!print.error && <View style={[styles.dot, { backgroundColor: print.isSuccess ? '#3fb27f' : c.line }]} />}
              <Text style={[styles.printerText, { color: print.error ? c.danger : c.muted }]}>
                {print.error ? print.error.message : print.isSuccess ? 'Rapport imprimé' : 'Impression…'}
              </Text>
            </View>
          )}
        </View>
        <View style={[styles.sums, { backgroundColor: c.surface }]}>
          {drawerSums(done, firstName).map((s, i, all) => {
            const style = [
              styles.sum,
              { color: s.kind === 'gap' && gap < 0 ? c.onTint : c.text },
              s.kind && styles.strong,
            ]
            return (
              <View key={s.label} style={[styles.line, i < all.length - 1 && { borderBottomWidth: 1.5, borderStyle: 'dashed', borderColor: c.line }]}>
                <Text style={style}>{s.label}</Text>
                <Text style={style}>{s.value}</Text>
              </View>
            )
          })}
        </View>
      </ScrollView>

      <View style={styles.acts}>
        <View style={styles.pair}>
          <Pressable onPress={reprint} disabled={print.isPending} accessibilityRole="button" style={[styles.act, { backgroundColor: c.surface }]}>
            <Icon name="printer" color={c.text} />
            <Text style={[styles.actText, { color: c.text }]}>Réimprimer</Text>
          </Pressable>
          <Pressable onPress={whatsapp} accessibilityRole="button" style={[styles.act, { backgroundColor: c.surface }]}>
            <Icon name="wa" color={c.text} />
            <Text style={[styles.actText, { color: c.text }]}>WhatsApp</Text>
          </Pressable>
        </View>
        <Pressable onPress={finish} accessibilityRole="button" style={[styles.next, { backgroundColor: c.mango }]}>
          <Text style={[styles.nextText, { color: c.onMango }]}>Terminé</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 170 },
  done: { alignItems: 'center', paddingTop: 18 },
  check: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#3fb27f', alignItems: 'center', justifyContent: 'center' },
  warn: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  warnText: { fontFamily: font.display, fontSize: 30.4 },
  title: { fontFamily: font.display, fontSize: 23.2, marginTop: 10 },
  said: { fontFamily: font.text, fontSize: 16, fontVariant: ['tabular-nums'] },
  printer: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6, paddingHorizontal: 26 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  printerText: { fontFamily: font.text, fontSize: 14.1, textAlign: 'center' },
  sums: { marginHorizontal: 18, marginTop: 14, paddingVertical: 6, paddingHorizontal: 16, borderRadius: 22 },
  line: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9 },
  sum: { fontFamily: font.text, fontSize: 16, lineHeight: 23, fontVariant: ['tabular-nums'] },
  strong: { fontFamily: font.bold },
  acts: { position: 'absolute', left: 18, right: 18, bottom: 22, gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  act: { flex: 1, height: 52, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actText: { fontFamily: font.bold, fontSize: 16 },
  next: { height: 58, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  nextText: { fontFamily: font.display, fontSize: 17.6 },
})
