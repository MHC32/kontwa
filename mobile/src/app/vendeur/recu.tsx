import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Circle } from 'react-native-svg'
import { formatHtg } from '../../../../shared/money'
import { useBasket } from '../../lib/basket'
import { useReceiptTexts } from '../../lib/checkout'
import { printPaper, usePrinter } from '../../lib/printer'
import { asText, type Paper, paperLines } from '../../lib/receipt'
import { useSession } from '../../lib/session'
import { type Colors, font, useColors } from '../../lib/theme'
import { Icon } from '../../ui/Icon'

/** A bite every 16 px, as the prototype's mask: wide enough for any phone. */
const SCALLOPS = Array.from({ length: 40 }, (_, i) => 8 + i * 16)

type Job = { paper: Paper; copies: number; drawer: boolean }

/** The sale is written: the change to give, the receipt, and the next customer. */
export default function Receipt() {
  const c = useColors()
  const { till, shift } = useSession()
  const { done } = useBasket()
  const texts = useReceiptTexts()
  const { printer, settings } = usePrinter()
  const print = useMutation({ mutationFn: ({ paper, copies, drawer }: Job) => printPaper(paper, till?.logoId ?? null, { copies, drawer }) })
  const paper =
    done && till && shift
      ? paperLines(done, till.name, till.address, shift.seller.fullName.trim().split(/\s+/)[0] ?? '', texts.data?.footer ?? '')
      : null

  // By itself, once per sale, when the shop's own words have arrived (or will not): the receipts the settings ask for,
  // and the drawer after cash. Either can be off without the other.
  const printed = useRef<number | null>(null)
  const ready = !!printer && !!paper && !texts.isPending
  useEffect(() => {
    if (!ready || !done || !paper || printed.current === done.id) return
    printed.current = done.id
    const copies = settings.auto ? settings.copies : 0
    const drawer = settings.drawer.sale && done.payments.some((p) => p.tenderedCents !== null) // only cash says what was handed over
    if (copies > 0 || drawer) print.mutate({ paper, copies, drawer })
  })
  if (!done || !till || !paper) return null
  // One copy. The drawer only again when the job that should have opened it failed: it goes out last, so it did not.
  const drawerShut = print.isError && !!print.variables?.drawer
  const reprint = () => (printer ? print.mutate({ paper, copies: 1, drawer: drawerShut }) : router.push('/vendeur/imprimante'))
  // Nothing said while no receipt was asked for: a drawer that opens shows itself.
  const receipt = print.variables && print.variables.copies > 0
  const whatsapp = () => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(asText(paper))}`)

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.done}>
          <View style={styles.check}>
            <Icon name="check" color="#fff" size={34} weight={3} />
          </View>
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            Vente enregistrée
          </Text>
          <Text style={[styles.change, { color: c.muted }]}>Rendu : {formatHtg(done.changeCents)}</Text>
          {printer && (receipt || print.error) && (
            <View style={styles.printer} accessibilityRole="alert">
              {!print.error && <View style={[styles.dot, { backgroundColor: print.isSuccess ? '#3fb27f' : c.line }]} />}
              <Text style={[styles.printerText, { color: print.error ? c.danger : c.muted }]}>
                {print.error ? print.error.message : print.isSuccess ? 'Reçu imprimé' : 'Impression…'}
              </Text>
            </View>
          )}
        </View>
        <PaperView paper={paper} c={c} />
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
        <Pressable onPress={() => router.dismissTo('/vendeur')} accessibilityRole="button" style={[styles.next, { backgroundColor: c.mango }]}>
          <Text style={[styles.nextText, { color: c.onMango }]}>Vente suivante</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}

function Row({
  left,
  right,
  bold = false,
  big = false,
  center = false,
}: {
  left: string
  right?: string
  bold?: boolean
  big?: boolean
  center?: boolean
}) {
  const style = [styles.mono, (bold || big) && styles.monoBold, big && styles.monoBig]
  if (center) return <Text style={[...style, styles.center]}>{left}</Text>
  return (
    <View style={styles.row}>
      <Text style={[...style, styles.shrink]}>{left}</Text>
      <Text style={style}>{right}</Text>
    </View>
  )
}

/** Thermal paper: off-white, monospaced, its bottom edge torn in scallops. */
function PaperView({ paper, c }: { paper: Paper; c: Colors }) {
  const rule = <View style={styles.rule} />
  return (
    <View style={styles.paperWrap}>
      <View style={styles.paper}>
        {paper.head.map((t, i) => (
          <Text key={t} style={[styles.mono, styles.center, i === 0 && styles.monoBold]}>
            {t}
          </Text>
        ))}
        {rule}
        <Row left={paper.when[0]} right={paper.when[1]} />
        <Row left="Servi par" right={paper.seller} />
        {rule}
        {paper.items.map((i) => (
          <Row key={i.id} left={i.what} right={i.cents} />
        ))}
        {rule}
        <Row left="Total" right={paper.total} big />
        {paper.paid.map(([a, b]) => (
          <Row key={a} left={a} right={b} />
        ))}
        {paper.change && <Row left="Rendu" right={paper.change} />}
        {paper.footer !== '' && (
          <>
            {rule}
            <Row left={paper.footer} bold center />
          </>
        )}
      </View>
      <Svg width="100%" height={7} style={styles.scallops}>
        {SCALLOPS.map((cx) => (
          <Circle key={cx} cx={cx} cy={7} r={7} fill={c.bg} />
        ))}
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 170 },
  done: { alignItems: 'center', paddingTop: 18 },
  check: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#3fb27f', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: font.display, fontSize: 23.2, marginTop: 10 },
  change: { fontFamily: font.text, fontSize: 16 },
  printer: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6, paddingHorizontal: 26 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  printerText: { fontFamily: font.text, fontSize: 14.1, textAlign: 'center' },
  paperWrap: { marginHorizontal: 26, marginTop: 16 },
  paper: { backgroundColor: '#fffdf8', paddingTop: 16, paddingHorizontal: 16, paddingBottom: 22, borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  scallops: { position: 'absolute', bottom: 0, left: 0 },
  mono: { fontFamily: font.mono, fontSize: 13, lineHeight: 20, color: '#2b2b38' },
  monoBold: { fontFamily: font.monoBold },
  monoBig: { fontSize: 15 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  shrink: { flexShrink: 1 },
  rule: { borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: '#c8c8d4', marginVertical: 8 },
  acts: { position: 'absolute', left: 18, right: 18, bottom: 22, gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  act: { flex: 1, height: 52, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actText: { fontFamily: font.bold, fontSize: 16 },
  next: { height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  nextText: { fontFamily: font.display, fontSize: 17.6 },
})
