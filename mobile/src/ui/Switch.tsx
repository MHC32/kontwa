import { Pressable, StyleSheet, View } from 'react-native'
import { useColors } from '../lib/theme'

/** The prototype's `.switch`: a 52 × 32 track, its knob on the right when on. */
export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  const c = useColors()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      hitSlop={10}
      onPress={() => onChange(!on)}
      style={[styles.track, { backgroundColor: on ? c.strong : c.line }]}
    >
      <View style={[styles.knob, on ? styles.on : styles.off]} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  track: { width: 52, height: 32, borderRadius: 16 },
  knob: { position: 'absolute', top: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff' },
  on: { right: 4 },
  off: { right: 24 },
})
