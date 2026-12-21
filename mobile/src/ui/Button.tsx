import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native'
import { font, useColors } from '../lib/theme'

type Props = { label: string; onPress: () => void; kind?: 'main' | 'plain'; pending?: boolean; disabled?: boolean }

/** A button stays pressed-looking and refuses a second tap while its answer is on the way. */
export function Button({ label, onPress, kind = 'main', pending = false, disabled = false }: Props) {
  const c = useColors()
  const off = disabled || pending
  const [bg, fg] = kind === 'main' ? [c.mango, c.onMango] : [c.surface, c.text]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: pending }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}
    >
      {pending ? <ActivityIndicator color={fg} /> : <Text style={[styles.label, { color: fg }]}>{label}</Text>}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: 56, borderRadius: 19, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  label: { fontFamily: font.display, fontSize: 17 },
})
