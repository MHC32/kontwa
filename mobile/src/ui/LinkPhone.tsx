import { useMutation } from '@tanstack/react-query'
import { router, useGlobalSearchParams } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useCustomer } from '../lib/customer'
import { useSession } from '../lib/session'
import { font, useColors } from '../lib/theme'
import { Button } from './Button'
import { CodeScanner } from './CodeScanner'
import { Field } from './Field'
import { Halo } from './Halo'
import { Sun } from './Sun'
import { Title } from './Title'

/** The QR code of the back-office holds a link to the web space (older ones: to this screen); typed by hand, it is the eight letters alone. */
export const codeIn = (read: string) => /[?&]code=([A-Z0-9]+)/i.exec(read)?.[1] ?? read

/** The shop gives a code, this phone becomes the customer's: no account, no password, no paid SMS. */
export function LinkPhone() {
  const c = useColors()
  const { phone, link } = useCustomer()
  const { side, chooseSide } = useSession()
  // Opened from the QR code read by the phone's own camera.
  const { code: opened } = useGlobalSearchParams<{ code?: string }>()
  const [code, setCode] = useState(opened ?? '')
  const [scanning, setScanning] = useState(false)
  const send = useMutation({
    mutationFn: async (typed: string) => {
      await link(typed)
      if (side === null) await chooseSide('customer')
    },
    onSuccess: () => router.replace('/client'),
  })
  const read = (text: string) => {
    const found = codeIn(text)
    setCode(found)
    setScanning(false)
    send.mutate(found)
  }
  const sell = async () => {
    await chooseSide(null)
    router.replace('/')
  }

  if (scanning) {
    return (
      <SafeAreaView style={[styles.fill, { backgroundColor: c.bg }]}>
        <Title text="Le code du magasin" onBack={() => setScanning(false)} />
        <View style={styles.camera}>
          <CodeScanner qrOnly onCode={read} hint="Le QR code sur l’écran du magasin" />
        </View>
      </SafeAreaView>
    )
  }
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.fill}>
        <KeyboardAvoidingView behavior="height" style={styles.fill}>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {phone && <Title text="Ajouter un magasin" />}
            <View style={styles.inner}>
              {!phone && <Sun size={56} color={c.text} spin />}
              {!phone && (
                <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
                  Vos points,{'\n'}dans ce téléphone
                </Text>
              )}
              <Text style={[styles.lead, { color: c.muted }]}>
                Demandez au magasin de lier votre téléphone. Il vous montre un code : scannez-le, ou tapez-le ici.
              </Text>
              <Field
                label="Code du magasin"
                value={code}
                onChangeText={setCode}
                placeholder="ABCD 2345"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={20}
              />
              {send.error && (
                <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
                  {send.error.message}
                </Text>
              )}
              <Button label="Lier mon téléphone" pending={send.isPending} disabled={!code.trim()} onPress={() => send.mutate(code)} />
              <Button label="Scanner le code" kind="plain" onPress={() => setScanning(true)} />
              {!phone && (
                <Pressable accessibilityRole="button" onPress={sell} style={styles.other}>
                  <Text style={[styles.otherText, { color: c.strong }]}>Je ne suis pas client</Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { flexGrow: 1 },
  inner: { padding: 26, gap: 14 },
  title: { fontFamily: font.display, fontSize: 37.6, lineHeight: 39, letterSpacing: -0.56, marginTop: 8 },
  lead: { fontFamily: font.text, fontSize: 16.8, lineHeight: 24 },
  error: { fontFamily: font.medium, fontSize: 15 },
  camera: { flex: 1, margin: 18, borderRadius: 28, overflow: 'hidden' },
  other: { alignSelf: 'center', padding: 12 },
  otherText: { fontFamily: font.bold, fontSize: 15 },
})
