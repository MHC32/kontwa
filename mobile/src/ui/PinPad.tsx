import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { type Key, PIN_LENGTH } from '../lib/pin'
import { font, useColors } from '../lib/theme'

type Props = {
  typed: string
  onKey: (key: Key) => void
  /** Said between the dots and the keys: who is welcome, or what went wrong. */
  hint: ReactNode
  /** "Pointer": the next PIN notes an arrival or a departure instead of opening a sale. Not there for a customer's own PIN. */
  onClock?: () => void
  clocking?: boolean
  disabled?: boolean
}

const DOTS = Array.from({ length: PIN_LENGTH }, (_, i) => i + 1)
const ROWS: Key[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

/** Four dots and a round keypad. The dots never show the digits: someone may be standing behind the counter. */
export function PinPad({ typed, onKey, hint, onClock, clocking = false, disabled = false }: Props) {
  const c = useColors()
  const shadow = `0 1px 0 ${c.line}, 0 10px 22px -16px #1a1c3866`
  const digit = (k: Key) => (
    <Pressable
      key={k}
      accessibilityRole="button"
      accessibilityLabel={k}
      disabled={disabled}
      onPress={() => onKey(k)}
      style={({ pressed }) => [
        styles.key,
        { backgroundColor: pressed ? c.wall : c.surface, boxShadow: shadow, transform: [{ scale: pressed ? 0.92 : 1 }] },
      ]}
    >
      <Text style={[styles.digit, { color: c.text }]}>{k}</Text>
    </Pressable>
  )
  const ghost = (label: string, onPress: () => void, on = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.key, on && { backgroundColor: c.wall }, { transform: [{ scale: pressed ? 0.92 : 1 }] }]}
    >
      <Text style={[styles.ghost, { color: on ? c.onWall : c.muted }]}>{label}</Text>
    </Pressable>
  )
  return (
    <View>
      <View style={styles.dots} accessible accessibilityLabel={`${typed.length} chiffres sur ${PIN_LENGTH}`}>
        {DOTS.map((n) => {
          const on = n <= typed.length
          return (
            <View
              key={n}
              style={[styles.dot, { borderColor: c.strong, backgroundColor: on ? c.strong : 'transparent', transform: [{ scale: on ? 1.08 : 1 }] }]}
            />
          )
        })}
      </View>
      {hint}
      <View style={styles.keys}>
        {ROWS.map((row) => (
          <View key={row.join()} style={styles.row}>
            {row.map(digit)}
          </View>
        ))}
        <View style={styles.row}>
          {ghost('Effacer', () => onKey('erase'))}
          {digit('0')}
          {onClock ? ghost('Pointer', onClock, clocking) : <View style={styles.key} />}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  dots: { flexDirection: 'row', gap: 16, justifyContent: 'center', marginTop: 26, marginBottom: 8 },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
  keys: { marginTop: 18, gap: 14, alignItems: 'center' },
  row: { flexDirection: 'row', gap: 26 },
  key: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  digit: { fontFamily: font.display, fontSize: 27 },
  ghost: { fontFamily: font.medium, fontSize: 15.2 },
})
