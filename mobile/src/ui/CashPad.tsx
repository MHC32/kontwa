import { Pressable, StyleSheet, Text, View } from 'react-native'
import { formatHtg } from '../../../shared/money'
import { typed } from '../lib/drawer'
import { font, useColors } from '../lib/theme'
import { Awning } from './Awning'

/** The big card of the drawer screens: under the awning, what is typed. `out` when the money leaves the drawer. */
export function CashTotal({ label, gourdes, line, out = false }: { label: string; gourdes: number; line?: string; out?: boolean }) {
  const c = useColors()
  const ink = out ? c.onTint : c.onWall
  return (
    <View style={[styles.total, { backgroundColor: out ? c.tint : c.wall }]}>
      <View style={styles.awning}>
        <Awning height={20} />
      </View>
      <Text style={[styles.small, { color: ink }]}>{label}</Text>
      <Text style={[styles.big, { color: ink }]} accessibilityLabel={`${label} : ${formatHtg(gourdes * 100)}`}>
        {formatHtg(gourdes * 100)}
      </Text>
      {line && <Text style={[styles.line, { color: ink }]}>{line}</Text>}
    </View>
  )
}

const ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
]

/** The prototype's `.pad`: three by four keys, "Effacer" bottom left. A phone number has no "00": `last` leaves its place empty. */
export function Keys({ onKey, last = '00' }: { onKey: (key: string) => void; last?: '00' | null }) {
  const c = useColors()
  return (
    <View style={styles.pad}>
      {[...ROWS, ['del', '0', last ?? '']].map((row) => (
        <View key={row.join()} style={styles.row}>
          {row.map((k) =>
            k === '' ? (
              <View key="empty" style={styles.key} />
            ) : (
              <Pressable
                key={k}
                onPress={() => onKey(k)}
                accessibilityRole="button"
                accessibilityLabel={k === 'del' ? 'Effacer' : k}
                style={({ pressed }) => [styles.key, { backgroundColor: pressed ? c.wall : c.surface, transform: [{ scale: pressed ? 0.94 : 1 }] }]}
              >
                <Text style={k === 'del' ? [styles.ghost, { color: c.muted }] : [styles.digit, { color: c.text }]}>
                  {k === 'del' ? 'Effacer' : k}
                </Text>
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  )
}

/** Whole gourdes on a pad, and the usual floats to take in one touch. */
export function CashPad({ gourdes, onChange, quick }: { gourdes: number; onChange: (gourdes: number) => void; quick?: number[] }) {
  const c = useColors()
  return (
    <>
      {quick && (
        <View style={styles.quick}>
          {quick.map((g) => (
            <Pressable
              key={g}
              onPress={() => onChange(g)}
              accessibilityRole="button"
              accessibilityLabel={formatHtg(g * 100)}
              style={[styles.quickKey, { backgroundColor: c.surface }]}
            >
              <Text style={[styles.quickText, { color: c.text }]}>{g.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Keys onKey={(k) => onChange(typed(gourdes, k))} />
    </>
  )
}

/** The prototype's `.cta`: higher than a plain button, held at the bottom of the screen. */
export function Cta({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.cta, { backgroundColor: c.mango, opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      <Text style={[styles.ctaText, { color: c.onMango }]}>{label}</Text>
    </Pressable>
  )
}

/** The prototype's `.line-btn`: the quiet way out, outlined, at the bottom or `above` the Cta. */
export function LineCta({
  label,
  onPress,
  above = false,
  disabled = false,
}: {
  label: string
  onPress: () => void
  above?: boolean
  disabled?: boolean
}) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={[styles.lineCta, { borderColor: c.line, bottom: above ? 96 : 22, opacity: disabled ? 0.45 : 1 }]}
    >
      <Text style={[styles.lineText, { color: c.text }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  total: { marginHorizontal: 18, marginTop: 12, borderRadius: 28, paddingTop: 34, paddingHorizontal: 22, paddingBottom: 20, overflow: 'hidden' },
  awning: { position: 'absolute', top: 0, left: 0, right: 0 },
  small: { fontFamily: font.text, fontSize: 15.2 },
  big: { fontFamily: font.display, fontSize: 43.2, lineHeight: 45, letterSpacing: -0.65, marginTop: 4, fontVariant: ['tabular-nums'] },
  line: { fontFamily: font.text, fontSize: 14.7, marginTop: 8, opacity: 0.85 },
  quick: { flexDirection: 'row', gap: 8, paddingHorizontal: 18, paddingTop: 14 },
  quickKey: { flex: 1, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  quickText: { fontFamily: font.bold, fontSize: 14.4, fontVariant: ['tabular-nums'] },
  pad: { gap: 9, paddingHorizontal: 18, paddingTop: 14 },
  row: { flexDirection: 'row', gap: 9 },
  key: { flex: 1, height: 52, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  digit: { fontFamily: font.display, fontSize: 22.4 },
  ghost: { fontFamily: font.medium, fontSize: 14.4 },
  cta: { position: 'absolute', left: 18, right: 18, bottom: 22, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: font.display, fontSize: 18.4 },
  lineCta: {
    position: 'absolute',
    left: 18,
    right: 18,
    height: 56,
    borderRadius: 19,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineText: { fontFamily: font.bold, fontSize: 16 },
})
