import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatHtg, formatTime, plural } from '../../../../shared/money'
import { forget, offlineCode, useSendWaiting, type Waiting } from '../../lib/offline'
import { useLeave } from '../../lib/session'
import { type Colors, font, useColors } from '../../lib/theme'
import { Cta, LineCta } from '../../ui/CashPad'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/** Where the seller was going when the sales held them: another seller, or the customer's side. */
const EXITS = {
  vendeur: { title: 'Changer de vendeur', go: 'Changer de vendeur', to: 'seller' },
  client: { title: 'Côté client', go: 'Passer côté client', to: 'customer' },
} as const

/**
 * The sales made without network, still on the phone (prototype, screen 16). Nobody leaves while one is still to send:
 * the next session would send it, but a phone switched to the customer's side, or forgotten, never would.
 * The ones the API refused are listed too, with its reason, for someone to settle by hand.
 */
export default function WaitingSales() {
  const c = useColors()
  const pour = useLocalSearchParams<{ pour?: string }>().pour
  // Opened from the shelf's band, nobody is leaving: only the list.
  const exit = pour === 'vendeur' || pour === 'client' ? EXITS[pour] : null
  const { waiting, refused, pending, send } = useSendWaiting()
  const leave = useLeave()
  const [trying, setTrying] = useState(false)
  const retry = async () => {
    setTrying(true)
    try {
      await send()
    } finally {
      setTrying(false)
    }
  }
  const remove = (sale: Waiting) =>
    Alert.alert(
      `Retirer la vente ${offlineCode(sale.clientId)} ?`,
      `Le serveur l’a refusée : ${sale.refused}. Retirée, elle ne sera jamais enregistrée, ni dans la caisse ni dans le stock. Refaites-la d’abord à la main, pour ${formatHtg(sale.body.offline.totalCents)}.`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Retirer', style: 'destructive', onPress: () => forget(sale.clientId) },
      ],
    )

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text={exit?.title ?? 'Ventes à envoyer'} />
      <ScrollView contentContainerStyle={styles.body}>
        <View style={[styles.held, { backgroundColor: c.tint }]}>
          <Text style={[styles.heldTitle, { color: c.onTint }]} accessibilityRole="header">
            {pending > 1
              ? `${plural(pending, 'vente')} ne sont pas encore envoyées`
              : pending
                ? '1 vente n’est pas encore envoyée'
                : refused.length
                  ? `${plural(refused.length, 'vente')} ${refused.length > 1 ? 'refusées' : 'refusée'} par le serveur`
                  : 'Toutes les ventes sont envoyées'}
          </Text>
          <Text style={[styles.heldText, { color: c.onTint }]}>
            {pending
              ? `${pending > 1 ? 'Elles partiront' : 'Elle partira'} dès que le réseau revient. Gardez le téléphone allumé et attendez avant de ${(exit?.go ?? 'changer de vendeur').toLowerCase()}.`
              : waiting.length
                ? 'Le serveur a refusé celles qui restent : touchez-en une pour voir pourquoi.'
                : 'Plus rien n’attend sur ce téléphone.'}
          </Text>
        </View>
        <View style={styles.queue}>
          {waiting.map((sale) => (
            <Row key={sale.clientId} sale={sale} onPress={sale.refused === null ? undefined : () => remove(sale)} c={c} />
          ))}
        </View>
      </ScrollView>
      <LineCta label={trying ? 'Envoi…' : 'Réessayer maintenant'} onPress={retry} disabled={trying || !waiting.length} above={!!exit} />
      {exit && <Cta label={exit.go} onPress={() => leave(exit.to)} disabled={pending > 0} />}
    </SafeAreaView>
  )
}

function Row({ sale, onPress, c }: { sale: Waiting; onPress?: () => void; c: Colors }) {
  const code = offlineCode(sale.clientId)
  const total = formatHtg(sale.body.offline.totalCents)
  const refused = sale.refused !== null
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`Vente ${code}, ${total}, ${refused ? `refusée : ${sale.refused}` : 'à envoyer'}`}
      style={[styles.hist, { backgroundColor: c.surface }]}
    >
      <View style={[styles.icon, { backgroundColor: c.wall }]}>
        <Icon name="cash" color={c.onWall} size={26} />
      </View>
      <View style={styles.what}>
        {/* An HC code is longer than the prototype's: it may take two lines rather than be cut. */}
        <Text style={[styles.code, { color: c.text }]} numberOfLines={2}>
          Vente {code}
        </Text>
        <Text style={[styles.small, { color: c.muted }]} numberOfLines={refused ? 2 : 1}>
          {refused ? sale.refused : `${formatTime(sale.body.offline.soldAt)}, espèces`}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.total, { color: c.text }]}>{total}</Text>
        <Text style={[styles.small, { color: refused ? c.danger : c.muted }]}>{refused ? 'Refusée' : 'À envoyer'}</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 170 },
  held: { marginHorizontal: 18, marginTop: 14, padding: 16, borderRadius: 24 },
  heldTitle: { fontFamily: font.display, fontSize: 19.2, lineHeight: 23 },
  heldText: { fontFamily: font.text, fontSize: 14.7, lineHeight: 21.3, marginTop: 6 },
  queue: { paddingHorizontal: 18, paddingTop: 6 },
  hist: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 20, marginBottom: 8 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  what: { flex: 1 },
  code: { fontFamily: font.bold, fontSize: 15.7 },
  small: { fontFamily: font.text, fontSize: 13.6 },
  right: { alignItems: 'flex-end' },
  total: { fontFamily: font.bold, fontSize: 16, fontVariant: ['tabular-nums'] },
})
