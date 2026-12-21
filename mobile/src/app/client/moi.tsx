import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useCustomer, useMe } from '../../lib/customer'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { PillNav } from '../../ui/PillNav'
import { ShopLogo } from '../../ui/ShopLogo'

/** The shops that know this phone, and the two ways out: to the other side, or off this phone. */
export default function Me() {
  const c = useColors()
  const { leave } = useCustomer()
  const { chooseSide } = useSession()
  const shops = useMe().data?.shops ?? []
  const remove = useMutation({ mutationFn: leave, onError: (error) => Alert.alert('Téléphone non retiré', error.message) })
  const askRemove = () =>
    Alert.alert('Retirer ce téléphone ?', 'Vos points et vos cartes restent dans vos magasins. Il faudra un nouveau code pour les revoir ici.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Retirer', style: 'destructive', onPress: () => remove.mutate() },
    ])
  const sell = async () => {
    await chooseSide('seller')
    router.replace('/')
  }
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <SafeAreaView style={styles.screen}>
        <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
          {shops[0]?.fullName ?? 'Moi'}
        </Text>
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={[styles.head, { color: c.muted }]}>Mes magasins</Text>
          {shops.map((shop) => (
            <View key={shop.customerId} style={[styles.row, { backgroundColor: c.surface }]}>
              <ShopLogo name={shop.businessName} logoId={shop.logoId} size={44} />
              <Text style={[styles.shop, { color: c.text }]}>{shop.businessName}</Text>
            </View>
          ))}
          <Button label="Ajouter un magasin" onPress={() => router.push('/client/lier')} />
          <Text style={[styles.head, { color: c.muted }]}>Ce téléphone</Text>
          <Button label="Passer au côté vendeur" kind="plain" onPress={sell} />
          <Button label="Retirer ce téléphone" kind="plain" pending={remove.isPending} onPress={askRemove} />
        </ScrollView>
      </SafeAreaView>
      <PillNav on="Moi" />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  heading: { fontFamily: font.display, fontSize: 22.4, lineHeight: 42, paddingHorizontal: 22, paddingTop: 10, paddingBottom: 4 },
  body: { paddingHorizontal: 18, paddingBottom: 110, gap: 10 },
  head: { fontFamily: font.medium, fontSize: 15.2, marginTop: 12, marginHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 20 },
  shop: { fontFamily: font.bold, fontSize: 16 },
})
