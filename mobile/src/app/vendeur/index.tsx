import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { type Product, totals } from '../../../../shared/basket'
import { formatHtg, plural } from '../../../../shared/money'
import { ApiError, imageUrl } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { spoken, useDrawer, usePayRoute } from '../../lib/drawer'
import { useSendWaiting } from '../../lib/offline'
import { usePrinter, wakePrinter } from '../../lib/printer'
import { followShop } from '../../lib/push'
import { useLeave, useSession } from '../../lib/session'
import { asksFirst, useCategories, useClock, useFavorites, useProducts, useUnread } from '../../lib/shelf'
import { type Colors, font, useColors } from '../../lib/theme'
import { Icon } from '../../ui/Icon'
import { ShopLogo } from '../../ui/ShopLogo'

/** The tabs above the shelf: the favorites, everything, or one category. */
type Tab = 'favoris' | 'tout' | number

/** The shelf: touch an item, it goes into the basket floating at the bottom. */
export default function Sell() {
  const c = useColors()
  const { till, shift } = useSession()
  const { connected } = usePrinter()
  const { lines, add } = useBasket()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<Tab | null>(null) // null: the till opens on its favorites, if the shop has any
  const favorites = useFavorites()
  const anyFavorite = (favorites.data?.products.length ?? 0) > 0
  // The favorites gone meanwhile, the tab goes with them.
  const tab: Tab = chosen === null || (chosen === 'favoris' && !anyFavorite) ? (anyFavorite ? 'favoris' : 'tout') : chosen
  const text = search.trim()
  // A search from the favorites looks through the whole shop: the first tab must not hide the other items.
  const searched = useProducts(text, typeof tab === 'number' ? tab : null)
  // Until the favorites are known, nothing: "Tout" would show for a moment, then give way.
  const products = !text && (tab === 'favoris' || (chosen === null && favorites.isPending)) ? favorites : searched
  const categories = useCategories()
  const clock = useClock()
  const unread = useUnread().data?.unread ?? 0
  const drawer = useDrawer().data?.shift
  const payRoute = usePayRoute()
  const waiting = useSendWaiting()

  const session = shift?.token
  useEffect(() => {
    if (session) followShop(session)
  }, [session])
  useEffect(() => {
    wakePrinter()
  }, [])

  const leave = useLeave()
  // A sale made without network leaves with a session: whoever goes first sends it, or waits on screen 16.
  const unlessHeld = (to: 'seller' | 'customer') => async () => {
    const left = waiting.pending ? await waiting.send() : 0
    if (!left) return leave(to)
    router.push(`/vendeur/ventes?pour=${to === 'seller' ? 'vendeur' : 'client'}`)
  }
  // The prototype's head has two tools, the printer and the bell: the drawer and leaving are a touch on the shop.
  // Android shows three buttons at most, hence two questions.
  const askDrawer = () =>
    drawer
      ? Alert.alert('Ma caisse', `Ouverte depuis ${spoken(drawer.openedAt)}.`, [
          { text: 'Annuler', style: 'cancel' },
          { text: "Mouvement d'argent", onPress: () => router.push('/vendeur/mouvement') },
          { text: 'Fermer la caisse', onPress: () => router.push('/vendeur/fermer') },
        ])
      : router.push('/vendeur/ouvrir')
  const askLeave = () =>
    Alert.alert(
      till?.name ?? '',
      'Changer de vendeur : la personne suivante tapera son propre PIN.',
      [
        { text: 'Ma caisse', onPress: askDrawer },
        { text: 'Côté client', onPress: unlessHeld('customer') },
        { text: 'Changer de vendeur', onPress: unlessHeld('seller') },
      ],
      { cancelable: true },
    )
  // The shift is over (12 h, or the PIN was changed): the next person types theirs.
  const expired = [searched.error, favorites.error, categories.error].some((e) => e instanceof ApiError && e.status === 401)
  useEffect(() => {
    if (expired) void leave()
  })

  if (!till || !shift) return null
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)
  const { total } = totals({ lines, discounts: [] })
  const inBasket = (id: number) => lines.filter((l) => l.item.id === id).reduce((sum, l) => sum + l.quantity, 0)
  const firstName = shift.seller.fullName.trim().split(/\s+/)[0]
  const since = clock.data?.open ? `, depuis ${spoken(clock.data.open.inAt)}` : ''
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]} edges={['top']}>
      <View style={styles.head}>
        <Pressable onPress={askLeave} accessibilityRole="button" accessibilityLabel="Ma caisse, changer de vendeur" style={styles.shopButton}>
          <ShopLogo name={till.name} logoId={till.logoId} size={42} />
          <View style={styles.who}>
            <Text style={[styles.shop, { color: c.text }]} numberOfLines={1}>
              {till.name}
            </Text>
            <Text style={[styles.small, { color: c.muted }]} numberOfLines={1}>
              {firstName}
              {since}
            </Text>
          </View>
        </Pressable>
        <View style={styles.tools}>
          <Pressable
            onPress={() => router.push('/vendeur/imprimante')}
            accessibilityRole="button"
            accessibilityLabel={connected ? 'Imprimante connectée' : 'Imprimante non connectée'}
            style={[styles.round, { backgroundColor: c.surface }]}
          >
            <Icon name="printer" color={c.text} />
            {connected && <View style={[styles.dot, styles.ready, { borderColor: c.surface }]} />}
          </Pressable>
          <Pressable
            onPress={() => router.push('/vendeur/notifications')}
            accessibilityRole="button"
            accessibilityLabel={unread ? `Notifications, ${unread} nouvelles` : 'Notifications'}
            style={[styles.round, { backgroundColor: c.surface }]}
          >
            <Icon name="bell" color={c.text} />
            {unread > 0 && <View style={[styles.dot, { backgroundColor: c.mango, borderColor: c.surface }]} />}
          </Pressable>
        </View>
      </View>

      <Band waiting={waiting} c={c} />

      <View style={[styles.search, { backgroundColor: c.surface }]}>
        <Icon name="search" color={c.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Article ou code-barres"
          placeholderTextColor={c.muted}
          accessibilityLabel="Article ou code-barres"
          style={[styles.searchInput, { color: c.text }]}
        />
        <Pressable onPress={() => router.push('/vendeur/scanner')} accessibilityRole="button" style={[styles.scan, { backgroundColor: c.wall }]}>
          <Icon name="scan" color={c.onWall} size={20} />
          <Text style={[styles.scanText, { color: c.onWall }]}>Scanner</Text>
        </Pressable>
      </View>

      {/* A fixed band: a horizontal list measures itself too short on Android and cut the chips. */}
      <View style={styles.chipsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {anyFavorite && <Chip label="Favoris" star on={tab === 'favoris'} onPress={() => setChosen('favoris')} c={c} />}
          <Chip label="Tout" on={tab === 'tout'} onPress={() => setChosen('tout')} c={c} />
          {categories.data?.categories.map((k) => (
            <Chip key={k.id} label={k.name} on={tab === k.id} onPress={() => setChosen(k.id)} c={c} />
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
        // Two ways out of the bar: the count opens the basket to change it, "Encaisser" goes straight to paying.
        <View style={[styles.cart, { backgroundColor: c.slot }]}>
          {waiting.pending > 0 && (
            <Text style={[styles.wait, { backgroundColor: c.mango, color: c.onMango }]}>
              {`${plural(waiting.pending, 'vente')} ${waiting.pending > 1 ? 'attendent' : 'attend'} le réseau`}
            </Text>
          )}
          <Pressable
            onPress={() => router.push('/vendeur/panier')}
            accessibilityRole="button"
            accessibilityLabel={`Panier : ${plural(count, 'article')}, ${formatHtg(total)}`}
            style={styles.cartSum}
          >
            <Text style={styles.cartSmall}>{plural(count, 'article')}</Text>
            <Text style={styles.cartTotal}>{formatHtg(total)}</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push(payRoute)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.pay, { backgroundColor: c.mango, transform: [{ scale: pressed ? 0.96 : 1 }] }]}
          >
            <Text style={[styles.payText, { color: c.onMango }]}>Encaisser</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  )
}

/** Screen 15: a calm band, not an alert. Sales still on the phone, or no answer from the API. Touched, it lists them. */
function Band({ waiting, c }: { waiting: ReturnType<typeof useSendWaiting>; c: Colors }) {
  const { offline, pending, refused } = waiting
  if (!offline && !pending && !refused.length) return null
  const left = offline ? 'Hors ligne' : pending ? 'Envoi en attente' : refused.length > 1 ? 'Ventes refusées' : 'Vente refusée'
  const right = pending ? `${plural(pending, 'vente')} à envoyer` : refused.length ? `${plural(refused.length, 'vente')} à vérifier` : ''
  return (
    <Pressable
      onPress={() => router.push('/vendeur/ventes')}
      disabled={!pending && !refused.length}
      accessibilityRole="button"
      accessibilityLabel={[left, right].filter(Boolean).join(', ')}
      style={[styles.off, { backgroundColor: c.tint }]}
    >
      <View style={styles.offDot} />
      <Text style={[styles.offText, { color: c.onTint }]}>{left}</Text>
      {right !== '' && <Text style={[styles.offCount, { color: c.onTint }]}>{right}</Text>}
    </Pressable>
  )
}

function Chip({ label, star, on, onPress, c }: { label: string; star?: boolean; on: boolean; onPress: () => void; c: Colors }) {
  const color = on ? c.onStrong : c.muted
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, { backgroundColor: on ? c.strong : c.surface }]}
    >
      {star && <Icon name="star" color={color} size={16} />}
      <Text style={[styles.chipText, { color }]}>{label}</Text>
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
  shop: { fontFamily: font.display, fontSize: 17.3, lineHeight: 19 },
  small: { fontFamily: font.text, fontSize: 13.6 },
  tools: { flexDirection: 'row', gap: 6 },
  shopButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11 },
  dot: { position: 'absolute', top: 8, right: 8, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  ready: { backgroundColor: '#3fb27f' },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  off: {
    marginHorizontal: 18,
    marginBottom: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  offDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#e0a33a' },
  offText: { fontFamily: font.medium, fontSize: 14.4 },
  offCount: { marginLeft: 'auto', fontFamily: font.bold, fontSize: 14.4 },
  search: {
    marginHorizontal: 18,
    height: 50,
    borderRadius: 18,
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: { flex: 1, height: 50, fontFamily: font.text, fontSize: 16, padding: 0 },
  scan: { height: 40, paddingHorizontal: 13, borderRadius: 13, flexDirection: 'row', alignItems: 'center', gap: 7 },
  scanText: { fontFamily: font.bold, fontSize: 14.4 },
  chipsRow: { height: 54, flexShrink: 0 },
  chips: { gap: 8, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 4, alignItems: 'center' },
  // The star stands a non-breaking space (3.7 px) before its word, as in the prototype.
  chip: { height: 36, paddingHorizontal: 15, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 3.7 },
  chipText: { fontFamily: font.medium, fontSize: 14.7 },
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
    boxShadow: '0 20px 34px -16px #1d2040b0',
  },
  wait: {
    position: 'absolute',
    top: -12,
    left: 22,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 11,
    overflow: 'hidden',
    fontFamily: font.bold,
    fontSize: 12.5,
  },
  cartSmall: { color: '#c9cff5', fontFamily: font.text, fontSize: 13.6 },
  cartTotal: { color: '#fff', fontFamily: font.display, fontSize: 20.8 },
  cartSum: { flex: 1, height: '100%', justifyContent: 'center' },
  pay: { marginLeft: 'auto', height: 56, paddingHorizontal: 20, borderRadius: 19, justifyContent: 'center' },
  payText: { fontFamily: font.display, fontSize: 17.3 },
})
