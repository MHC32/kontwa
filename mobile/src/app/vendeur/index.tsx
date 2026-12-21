import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { type Product, totals } from '../../../../shared/basket'
import { formatHtg, plural } from '../../../../shared/money'
import { ApiError, imageUrl } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { useSession } from '../../lib/session'
import { useCategories, useProducts } from '../../lib/shelf'
import { type Colors, font, useColors } from '../../lib/theme'
import { ShopLogo } from '../../ui/ShopLogo'

/** Sizes, extras, a price or a weight to type: asked in the next step of this lot. Until then such an item waits. */
const asksFirst = (p: Product) => p.priceCents === null || p.soldBy === 'weight' || p.modifierIds.length > 0 || p.familyId !== null

/** The shelf: touch an item, it goes into the basket floating at the bottom. */
export default function Sell() {
  const c = useColors()
  const { till, shift, start } = useSession()
  const { lines, add } = useBasket()
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const products = useProducts(search.trim(), categoryId)
  const categories = useCategories()

  const leave = () => {
    start(null)
    router.replace('/vendeur/pin')
  }
  // The shift is over (12 h, or the PIN was changed): the next person types theirs.
  const expired = [products.error, categories.error].some((e) => e instanceof ApiError && e.status === 401)
  useEffect(() => {
    if (expired) leave()
  })

  if (!till || !shift) return null
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  const { total } = totals({ lines, discounts: [] })
  const inBasket = (id: number) => lines.filter((l) => l.item.id === id).reduce((sum, l) => sum + l.quantity, 0)

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]} edges={['top']}>
      <View style={styles.head}>
        <ShopLogo name={till.name} logoId={till.logoId} size={42} />
        <View style={styles.who}>
          <Text style={[styles.shop, { color: c.text }]} numberOfLines={1}>
            {till.name}
          </Text>
          <Text style={[styles.small, { color: c.muted }]}>{shift.seller.fullName}</Text>
        </View>
        <Pressable onPress={leave} accessibilityRole="button" style={[styles.round, { backgroundColor: c.surface }]}>
          <Text style={[styles.roundText, { color: c.text }]}>Fermer</Text>
        </Pressable>
      </View>

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Chercher un article"
        placeholderTextColor={c.muted}
        accessibilityLabel="Chercher un article"
        style={[styles.search, { backgroundColor: c.surface, color: c.text }]}
      />

      {/* A fixed band: a horizontal list measures itself too short on Android and cut the chips. */}
      <View style={styles.chipsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="Tout" on={categoryId === null} onPress={() => setCategoryId(null)} c={c} />
          {categories.data?.categories.map((k) => (
            <Chip key={k.id} label={k.name} on={categoryId === k.id} onPress={() => setCategoryId(k.id)} c={c} />
          ))}
        </ScrollView>
      </View>

      <FlatList
        data={products.data?.products ?? []}
        keyExtractor={(p) => String(p.id)}
        numColumns={2}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.grid}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: c.muted }]}>
            {products.isPending ? 'Chargement des articles…' : products.error ? products.error.message : 'Aucun article ne correspond.'}
          </Text>
        }
        renderItem={({ item }) => <Tile item={item} count={inBasket(item.id)} waits={asksFirst(item)} onPress={() => add(item)} c={c} />}
      />

      {count > 0 && (
        <Pressable
          onPress={() => router.push('/vendeur/panier')}
          accessibilityRole="button"
          accessibilityLabel={`Panier : ${plural(count, 'article')}, ${formatHtg(total)}`}
          style={[styles.cart, { backgroundColor: c.slot }]}
        >
          <View>
            <Text style={styles.cartSmall}>{plural(count, 'article')}</Text>
            <Text style={styles.cartTotal}>{formatHtg(total)}</Text>
          </View>
          <View style={[styles.pay, { backgroundColor: c.mango }]}>
            <Text style={[styles.payText, { color: c.onMango }]}>Voir le panier</Text>
          </View>
        </Pressable>
      )}
    </SafeAreaView>
  )
}

function Chip({ label, on, onPress, c }: { label: string; on: boolean; onPress: () => void; c: Colors }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, { backgroundColor: on ? c.strong : c.surface }]}
    >
      <Text style={[styles.chipText, { color: on ? c.onStrong : c.muted }]}>{label}</Text>
    </Pressable>
  )
}

function Tile({ item, count, waits, onPress, c }: { item: Product; count: number; waits: boolean; onPress: () => void; c: Colors }) {
  const price = item.priceCents === null ? 'Prix à la vente' : formatHtg(item.priceCents)
  return (
    <Pressable
      onPress={onPress}
      disabled={waits}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${price}${count ? `, ${count} dans le panier` : ''}${waits ? ', bientôt' : ''}`}
      style={({ pressed }) => [styles.tile, { backgroundColor: c.surface, opacity: waits ? 0.5 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] }]}
    >
      <View style={[styles.pic, { backgroundColor: item.color ?? c.wall }]}>
        {item.photoId ? (
          <Image source={{ uri: imageUrl(item.photoId) }} style={styles.photo} />
        ) : (
          <Text style={[styles.letter, { color: c.onWall }]}>{item.name.charAt(0)}</Text>
        )}
      </View>
      <Text style={[styles.name, { color: c.text }]} numberOfLines={2}>
        {item.name}
      </Text>
      <Text style={[styles.price, { color: c.text }]}>{waits ? 'Bientôt' : price}</Text>
      {count > 0 && (
        <View style={[styles.badge, { backgroundColor: c.strong }]}>
          <Text style={[styles.badgeText, { color: c.onStrong }]}>{count}</Text>
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12 },
  who: { flex: 1 },
  shop: { fontFamily: font.display, fontSize: 18 },
  small: { fontFamily: font.text, fontSize: 14 },
  round: { height: 42, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center' },
  roundText: { fontFamily: font.medium, fontSize: 14 },
  search: { marginHorizontal: 18, height: 50, borderRadius: 18, paddingHorizontal: 16, fontFamily: font.text, fontSize: 16 },
  chipsRow: { height: 58, flexShrink: 0 },
  chips: { gap: 8, paddingHorizontal: 18, alignItems: 'center' },
  chip: { height: 36, paddingHorizontal: 15, borderRadius: 18, justifyContent: 'center' },
  chipText: { fontFamily: font.medium, fontSize: 15 },
  grid: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 120, gap: 11 },
  row: { gap: 11 },
  empty: { fontFamily: font.text, fontSize: 16, textAlign: 'center', marginTop: 40 },
  tile: { flex: 1, padding: 8, paddingBottom: 12, borderRadius: 22 },
  pic: { height: 96, borderRadius: 16, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photo: { width: '100%', height: '100%' },
  letter: { fontFamily: font.display, fontSize: 36 },
  name: { fontFamily: font.medium, fontSize: 15, marginTop: 9, marginHorizontal: 4 },
  price: { fontFamily: font.bold, fontSize: 15, marginTop: 2, marginHorizontal: 4 },
  badge: {
    position: 'absolute',
    top: 14,
    right: 14,
    minWidth: 26,
    height: 26,
    paddingHorizontal: 7,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: font.bold, fontSize: 14 },
  cart: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 18,
    height: 72,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 8,
    elevation: 8,
  },
  cartSmall: { color: '#c9cff5', fontFamily: font.text, fontSize: 14 },
  cartTotal: { color: '#fff', fontFamily: font.display, fontSize: 21 },
  pay: { marginLeft: 'auto', height: 56, paddingHorizontal: 20, borderRadius: 19, justifyContent: 'center' },
  payText: { fontFamily: font.display, fontSize: 17 },
})
