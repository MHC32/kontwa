import { Pressable, StyleSheet, Text, View } from 'react-native'
import { type Key, PIN_LENGTH } from '../lib/pin'
import { font, useColors } from '../lib/theme'

type Props = { typed: string; onKey: (key: Key) => void; disabled?: boolean }

const DOTS = Array.from({ length: PIN_LENGTH }, (_, i) => i + 1)

const ROWS: Key[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

/** Four dots and a round keypad. The dots never show the digits: someone may be standing behind the counter. */
export function PinPad({ typed, onKey, disabled = false }: Props) {
  const c = useColors()
  const key = (k: Key, label: string, ghost = false) => (
    <Pressable
      key={k}
      accessibilityRole="button"
      accessibilityLabel={k === 'erase' ? 'Effacer' : label}
      disabled={disabled}
      onPress={() => onKey(k)}
      style={({ pressed }) => [
        styles.key,
        !ghost && { backgroundColor: pressed ? c.wall : c.surface },
        { transform: [{ scale: pressed ? 0.92 : 1 }] },
      ]}
    >
      <Text style={ghost ? [styles.ghost, { color: c.muted }] : [styles.digit, { color: c.text }]}>{label}</Text>
    </Pressable>
  )
  return (
    <View style={styles.pad}>
      <View style={styles.dots} accessible accessibilityLabel={`${typed.length} chiffres sur ${PIN_LENGTH}`}>
        {DOTS.map((n) => (
          <View key={n} style={[styles.dot, { borderColor: c.strong, backgroundColor: n <= typed.length ? c.strong : 'transparent' }]} />
        ))}
      </View>
      {ROWS.map((row) => (
        <View key={row.join()} style={styles.row}>
          {row.map((k) => key(k, k))}
        </View>
      ))}
      <View style={styles.row}>
        <View style={styles.key} />
        {key('0', '0')}
        {key('erase', 'Effacer', true)}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  pad: { alignItems: 'center', gap: 14 },
  dots: { flexDirection: 'row', gap: 16, marginBottom: 14 },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
  row: { flexDirection: 'row', gap: 26 },
  key: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  digit: { fontFamily: font.display, fontSize: 28 },
  ghost: { fontFamily: font.medium, fontSize: 15 },
})
