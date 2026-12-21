import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatDateTime } from '../../../../shared/money'
import { api } from '../../lib/api'
import { followShop } from '../../lib/push'
import { useSession } from '../../lib/session'
import type { Notice } from '../../lib/shelf'
import { font, useColors } from '../../lib/theme'
import { Icon } from '../../ui/Icon'

/** What changed in the shop: the same list as the back-office bell. Opening it marks everything read. */
export default function Notifications() {
  const c = useColors()
  const token = useSession().shift?.token
  const queryClient = useQueryClient()
  const list = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ notifications: Notice[] }>('/notifications', { token }),
    enabled: !!token,
  })
  const seen = useMutation({
    mutationFn: () => api<void>('/notifications/seen', { method: 'POST', token }),
    onSuccess: () => queryClient.setQueryData(['notifications', 'count'], { unread: 0 }),
  })
  const { mutate } = seen
  useEffect(() => {
    if (list.isSuccess) mutate() // after the list arrived: what was new stays marked on this visit
  }, [list.isSuccess, mutate])
  // Here the question makes sense: the person is looking at what they would be told.
  useEffect(() => {
    if (token) followShop(token, true)
  }, [token])

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.title}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={[styles.round, { backgroundColor: c.surface }]}
        >
          <Icon name="back" color={c.text} />
        </Pressable>
        <Text style={[styles.heading, { color: c.text }]} accessibilityRole="header">
          Notifications
        </Text>
      </View>
      <FlatList
        data={list.data?.notifications ?? []}
        keyExtractor={(n) => String(n.id)}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: c.muted }]}>
            {list.isPending ? 'Chargement…' : list.error ? list.error.message : 'Rien de nouveau. Les ruptures de stock s’affichent ici.'}
          </Text>
        }
        renderItem={({ item }) => (
          <View style={[styles.item, { backgroundColor: item.unread ? c.tint : c.surface }]}>
            <Text style={[styles.text, { color: item.unread ? c.onTint : c.text }]}>{item.text}</Text>
            <Text style={[styles.when, { color: item.unread ? c.onTint : c.muted }]}>{formatDateTime(item.createdAt)}</Text>
          </View>
        )}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 4 },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  heading: { fontFamily: font.display, fontSize: 22.4, letterSpacing: -0.34 },
  list: { padding: 18, gap: 10 },
  empty: { fontFamily: font.text, fontSize: 16, textAlign: 'center', marginTop: 40 },
  item: { borderRadius: 18, paddingVertical: 14, paddingHorizontal: 16, gap: 4 },
  text: { fontFamily: font.medium, fontSize: 16 },
  when: { fontFamily: font.text, fontSize: 13.6 },
})
