import { useInfiniteQuery } from '@tanstack/react-query'
import { SectionList, StyleSheet, Text, useColorScheme, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatAmount, formatTime, formatWhole } from '../../../../shared/money'
import { api } from '../../lib/api'
import { type Purchase, useCustomer } from '../../lib/customer'
import { byDay } from '../../lib/days'
import { font, useColors } from '../../lib/theme'
import { PillNav } from '../../ui/PillNav'
import { ShopLogo } from '../../ui/ShopLogo'

type Page = { purchases: Purchase[]; month: { totalCents: number; pointsEarned: number } }
const PAGE = 30

const signed = (points: number) => `${points < 0 ? '−' : '+'}${Math.abs(points)}`

/** What was bought in every shop, day after day, and what it brought in points. */
export default function Purchases() {
  const c = useColors()
  const plus = useColorScheme() === 'dark' ? '#7fd8a8' : '#2f8f63'
  const token = useCustomer().phone?.token
  const list = useInfiniteQuery({
    queryKey: ['purchases', token],
    queryFn: ({ pageParam }) => api<Page>(`/customer/purchases${pageParam ? `?before=${pageParam}` : ''}`, { token }),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.purchases.length === PAGE ? page.purchases.at(-1)!.id : undefined),
  })
  const month = list.data?.pages[0]?.month
  const days = byDay(list.data?.pages.flatMap((p) => p.purchases) ?? [])

  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <SafeAreaView style={styles.screen} edges={['top']}>
        <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
          Mes achats
        </Text>
        <SectionList
          sections={days}
          keyExtractor={(p) => String(p.id)}
          contentContainerStyle={styles.list}
          stickySectionHeadersEnabled={false}
          onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage()}
          refreshing={list.isRefetching}
          onRefresh={() => list.refetch()}
          ListHeaderComponent={
            month ? (
              <View style={[styles.month, { backgroundColor: c.mango }]}>
                <View>
                  <Text style={[styles.monthSmall, { color: c.onMango }]}>Ce mois-ci</Text>
                  <Text style={[styles.monthBig, { color: c.onMango }]}>{formatWhole(month.totalCents)}</Text>
                </View>
                <View style={styles.end}>
                  <Text style={[styles.monthSmall, { color: c.onMango }]}>Points gagnés</Text>
                  <Text style={[styles.monthBig, { color: c.onMango }]}>{signed(month.pointsEarned)}</Text>
                </View>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: c.muted }]}>
              {list.isPending
                ? 'Chargement…'
                : list.error
                  ? list.error.message
                  : 'Vos achats s’afficheront ici, quand le vendeur aura lu votre téléphone ou votre carte.'}
            </Text>
          }
          renderSectionHeader={({ section }) => <Text style={[styles.day, { color: c.muted }]}>{section.title}</Text>}
          renderItem={({ item }) => (
            <View style={[styles.row, { backgroundColor: c.surface }]}>
              <ShopLogo name={item.storeName} logoId={item.logoId} size={44} />
              <View style={styles.what}>
                <Text style={[styles.shop, { color: c.text }]} numberOfLines={1}>
                  {item.storeName}
                </Text>
                <Text style={[styles.when, { color: c.muted }]} numberOfLines={1}>
                  {[formatTime(item.createdAt), item.kind === 'refund' ? 'remboursé' : item.address].filter(Boolean).join(', ')}
                </Text>
              </View>
              <View style={styles.end}>
                <Text style={[styles.total, { color: c.text }]}>
                  {item.kind === 'refund' && '−'}
                  {formatAmount(item.totalCents)} HTG
                </Text>
                {item.points !== 0 && <Text style={[styles.pwen, { color: item.points > 0 ? plus : c.onTint }]}>{signed(item.points)} pwen</Text>}
              </View>
            </View>
          )}
        />
      </SafeAreaView>
      <PillNav on="Achats" />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  heading: { fontFamily: font.display, fontSize: 22.4, lineHeight: 42, letterSpacing: -0.34, paddingLeft: 22, paddingTop: 10, paddingBottom: 4 },
  month: {
    marginTop: 12,
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 24,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  monthSmall: { fontFamily: font.text, fontSize: 14.4, lineHeight: 21 },
  monthBig: { fontFamily: font.display, fontSize: 30.4, lineHeight: 32, letterSpacing: -0.45 },
  end: { alignItems: 'flex-end' },
  list: { paddingHorizontal: 18, paddingBottom: 120 },
  day: { fontFamily: font.medium, fontSize: 15.2, marginTop: 16, marginHorizontal: 4, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 20, marginBottom: 8 },
  what: { flex: 1 },
  shop: { fontFamily: font.bold, fontSize: 15.7 },
  when: { fontFamily: font.text, fontSize: 13.6 },
  total: { fontFamily: font.bold, fontSize: 16 },
  pwen: { fontFamily: font.bold, fontSize: 13.6 },
  empty: { fontFamily: font.text, fontSize: 16, textAlign: 'center', marginTop: 40, paddingHorizontal: 20 },
})
