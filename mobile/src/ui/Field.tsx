import { StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native'
import { font, useColors } from '../lib/theme'

/** A labelled text box. The label is the accessible name, so a screen reader says what to type. */
export function Field({ label, ...input }: TextInputProps & { label: string }) {
  const c = useColors()
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: c.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.muted}
        style={[styles.input, { backgroundColor: c.bg, color: c.text, borderColor: c.line }]}
        {...input}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { fontFamily: font.medium, fontSize: 15 },
  input: { minHeight: 52, borderRadius: 16, borderWidth: 1.5, paddingHorizontal: 16, fontFamily: font.text, fontSize: 16 },
})
