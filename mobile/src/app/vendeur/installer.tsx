import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { installTill, type Shop, signInManager } from '../../lib/install'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Awning } from '../../ui/Awning'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { ShopLogo } from '../../ui/ShopLogo'

/** Asked once per phone, to a manager: which shop does it sell for? Then everyone comes in with their PIN. */
export default function Install() {
  const c = useColors()
  const { install, chooseSide } = useSession()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [deviceName, setDeviceName] = useState('Téléphone')
  const login = useMutation({ mutationFn: () => signInManager(identifier, password) })
  const setUp = useMutation({
    mutationFn: (shop: Shop) => installTill(login.data!.token, shop, deviceName),
    onSuccess: async (till) => {
      await install(till)
      router.replace('/vendeur/pin')
    },
  })
  const error = login.error ?? setUp.error
  const back = async () => {
    await chooseSide(null)
    router.replace('/')
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.wall }]} edges={['bottom']}>
      <Awning height={46} />
      <KeyboardAvoidingView behavior="height" style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.title, { color: c.onWall }]}>{login.data ? 'Ce téléphone vend pour' : 'Installer la caisse'}</Text>
          <View style={[styles.card, { backgroundColor: c.surface }]}>
            {login.data ? (
              <>
                <Field label="Nom de ce téléphone dans la liste des caisses" value={deviceName} onChangeText={setDeviceName} maxLength={60} />
                {login.data.stores.map((shop) => (
                  <Pressable
                    key={shop.id}
                    accessibilityRole="button"
                    disabled={setUp.isPending || !deviceName.trim()}
                    onPress={() => setUp.mutate(shop)}
                    style={({ pressed }) => [styles.shop, { borderColor: c.line, backgroundColor: pressed ? c.wall : c.bg }]}
                  >
                    <ShopLogo name={shop.name} logoId={shop.logoId} size={46} />
                    <View style={styles.fill}>
                      <Text style={[styles.shopName, { color: c.text }]}>{shop.name}</Text>
                      {shop.address && <Text style={{ color: c.muted, fontFamily: font.text }}>{shop.address}</Text>}
                    </View>
                  </Pressable>
                ))}
                {login.data.stores.length === 0 && (
                  <Text style={{ color: c.muted, fontFamily: font.text }}>Ce compte ne travaille dans aucun magasin.</Text>
                )}
              </>
            ) : (
              <>
                <Text style={[styles.lead, { color: c.muted }]}>Le compte d’un responsable, une seule fois. Ensuite, chacun entre avec son PIN.</Text>
                <Field
                  label="E-mail ou téléphone"
                  value={identifier}
                  onChangeText={setIdentifier}
                  autoCapitalize="none"
                  autoComplete="username"
                  keyboardType="email-address"
                />
                <Field
                  label="Mot de passe"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  // Android keyboards capitalise the first letter even in a hidden field.
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  onSubmitEditing={() => login.mutate()}
                />
                <Button label="Continuer" pending={login.isPending} disabled={!identifier.trim() || !password} onPress={() => login.mutate()} />
              </>
            )}
            {error && (
              <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
                {error.message}
              </Text>
            )}
          </View>
          <Pressable accessibilityRole="button" onPress={back} style={styles.back}>
            <Text style={[styles.backText, { color: c.onWall }]}>Je ne suis pas vendeur</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  content: { padding: 20, gap: 18 },
  title: { fontFamily: font.display, fontSize: 32, lineHeight: 36 },
  card: { borderRadius: 22, padding: 20, gap: 16 },
  lead: { fontFamily: font.text, fontSize: 15 },
  shop: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 18, borderWidth: 1.5 },
  shopName: { fontFamily: font.bold, fontSize: 16 },
  error: { fontFamily: font.medium, fontSize: 15 },
  back: { alignSelf: 'center', padding: 12 },
  backText: { fontFamily: font.bold, fontSize: 15 },
})
