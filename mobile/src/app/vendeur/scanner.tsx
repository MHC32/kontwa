import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { type Product, totals } from '../../../../shared/basket'
import { formatHtg, plural } from '../../../../shared/money'
import { api } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { readHolder } from '../../lib/pay'
import { isPayCode } from '../../lib/pay-code'
import { useSession } from '../../lib/session'
import { asksFirst } from '../../lib/shelf'
import { font, useColors } from '../../lib/theme'
import { Button } from '../../ui/Button'
import { CodeScanner } from '../../ui/CodeScanner'
import { Title } from '../../ui/Title'

/** One item after the other into the basket. A customer's code says who is buying instead. */
export default function Scan() {
  const c = useColors()
  const token = useSession().shift?.token
  const { lines, add, setBuyer } = useBasket()
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null)
  const read = useMutation({
    mutationFn: async (code: string) => {
      if (isPayCode(code)) {
        const who = await readHolder(code, token!)
        setBuyer({ id: who.customerId, name: who.holderName, points: who.customerPoints, token: who.token })
        return { text: `Client : ${who.holderName}` }
      }
      const { products } = await api<{ products: Product[] }>(`/products?limit=5&search=${encodeURIComponent(code)}`, { token })
      // The search also looks into names: only the very code printed on the item counts here.
      const item = products.find((p) => p.barcode === code)
      if (!item) return { text: `Aucun article avec le code ${code}`, bad: true }
      if (asksFirst(item)) return { text: `${item.name} : à vendre depuis le back-office pour l’instant`, bad: true }
      add(item)
      return { text: `${item.name}, ${formatHtg(item.priceCents ?? 0)}` }
    },
    onSuccess: setSaid,
    onError: (error) => setSaid({ text: error.message, bad: true }),
  })
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Scanner" />
      <View style={styles.camera}>
        <CodeScanner onCode={(code) => read.mutate(code)} paused={read.isPending} hint="Le code-barres d’un article, ou le code du client" />
      </View>
      <View style={styles.foot}>
        <Text accessibilityRole="alert" style={[styles.said, { color: said?.bad ? c.danger : c.text }]}>
          {said?.text ?? 'Les articles s’ajoutent au panier.'}
        </Text>
        <Button
          label={count ? `${plural(count, 'article')}, ${formatHtg(totals({ lines, discounts: [] }).total)}` : 'Terminer'}
          onPress={() => router.back()}
        />
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  camera: { flex: 1, marginHorizontal: 18, marginTop: 12, borderRadius: 28, overflow: 'hidden' },
  foot: { padding: 18, gap: 14 },
  said: { fontFamily: font.medium, fontSize: 16, textAlign: 'center' },
})
