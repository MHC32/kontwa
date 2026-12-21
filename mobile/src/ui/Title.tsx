import { router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { font, useColors } from '../lib/theme'
import { Icon } from './Icon'

/** The head of an inner screen: the way back, and where you are. */
export function Title({ text, onBack = () => router.back() }: { text: string; onBack?: () => void }) {
  const c = useColors()
  return (
    <View style={styles.title}>
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Retour" style={[styles.round, { backgroundColor: c.surface }]}>
        <Icon name="back" color={c.text} />
      </Pressable>
      <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
        {text}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 4 },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  heading: { fontFamily: font.display, fontSize: 22.4, letterSpacing: -0.34 },
})
