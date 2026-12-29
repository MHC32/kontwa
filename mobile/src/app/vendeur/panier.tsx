import { router } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { type Line, lineKey, linePrice, totals } from '../../../../shared/basket'
import { formatHtg, formatQuantity } from '../../../../shared/money'
import { useBasket } from '../../lib/basket'
import { usePayRoute } from '../../lib/drawer'
import { type Colors, font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'

/** What the customer takes, line by line, and what it comes to with the taxes. Paying is the next step. */
export default function BasketScreen() {
  const c = useColors()
  const { lines, done, change, clear } = useBasket()
  const { gross, taxes, total } = totals({ lines, discounts: [] })
  const payRoute = usePayRoute()
  // The last line taken out: nothing left to show here.
  useEffect(() => {
    // Not after a sale: the receipt is on top, and going back would close it.
    if (lines.length === 0 && !done) router.back()
  }, [lines.length, done])

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.title}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={[styles.back, { backgroundColor: c.surface }]}
        >
          <Icon name="back" color={c.text} />
        </Pressable>
        <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
          Le panier
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {lines.map((line) => (
          <Row key={lineKey(line)} line={line} onChange={(quantity) => change(line, quantity)} c={c} />
        ))}

        <View style={[styles.sum, { backgroundColor: c.surface }]}>
          <Figure label="Sous-total" cents={gross} c={c} />
          {taxes.map((t) => (
            <Figure key={t.id} label={t.included ? `dont ${t.name}` : t.name} cents={t.cents} c={c} />
          ))}
          <View style={[styles.rule, { backgroundColor: c.line }]} />
          <Figure label="Total" cents={total} big c={c} />
        </View>
      </ScrollView>

      <View style={styles.foot}>
        <Pressable onPress={() => router.push(payRoute)} accessibilityRole="button" style={[styles.cta, { backgroundColor: c.mango }]}>
          <Text style={[styles.ctaText, { color: c.onMango }]}>Encaisser {formatHtg(total)}</Text>
        </Pressable>
        <Button label="Vider le panier" kind="plain" onPress={clear} />
      </View>
    </SafeAreaView>
  )
}

function Row({ line, onChange, c }: { line: Line; onChange: (quantity: number) => void; c: Colors }) {
  const name = line.item.name
  return (
    <View style={[styles.row, { backgroundColor: c.surface }]}>
      <View style={styles.what}>
        <Text style={[styles.name, { color: c.text }]}>{name}</Text>
        <Text style={[styles.unit, { color: c.muted }]}>
          {formatQuantity(line.quantity)} × {formatHtg(linePrice(line))}
        </Text>
      </View>
      <View style={styles.steps}>
        <Step label="−" name={`Un ${name} de moins`} onPress={() => onChange(line.quantity - 1)} c={c} />
        <Text style={[styles.count, { color: c.text }]}>{formatQuantity(line.quantity)}</Text>
        <Step label="+" name={`Un ${name} de plus`} onPress={() => onChange(line.quantity + 1)} c={c} />
      </View>
    </View>
  )
}

function Step({ label, name, onPress, c }: { label: string; name: string; onPress: () => void; c: Colors }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name} hitSlop={6} style={[styles.step, { backgroundColor: c.wall }]}>
      <Text style={[styles.stepText, { color: c.onWall }]}>{label}</Text>
    </Pressable>
  )
}

function Figure({ label, cents, big = false, c }: { label: string; cents: number; big?: boolean; c: Colors }) {
  const style = big ? styles.big : styles.figure
  return (
    <View style={styles.line}>
      <Text style={[style, { color: big ? c.text : c.muted }]}>{label}</Text>
      <Text style={[style, { color: c.text }]}>{formatHtg(cents)}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 6 },
  back: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cta: { height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: font.display, fontSize: 18.4 },
  heading: { fontFamily: font.display, fontSize: 24 },
  list: { padding: 18, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 20, gap: 10 },
  what: { flex: 1 },
  name: { fontFamily: font.medium, fontSize: 16 },
  unit: { fontFamily: font.text, fontSize: 14, marginTop: 2 },
  steps: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  step: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: font.display, fontSize: 22 },
  count: { fontFamily: font.bold, fontSize: 16, minWidth: 22, textAlign: 'center' },
  sum: { marginTop: 6, padding: 18, borderRadius: 22, gap: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
  figure: { fontFamily: font.text, fontSize: 15 },
  rule: { height: 1, marginVertical: 4 },
  big: { fontFamily: font.display, fontSize: 22 },
  foot: { padding: 18, gap: 10 },
})
