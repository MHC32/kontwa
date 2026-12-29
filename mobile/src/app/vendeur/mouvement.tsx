import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError } from '../../lib/api'
import { type Drawer, useDrawer, useDrawerChange, useRights, useSendOnce } from '../../lib/drawer'
import { PIN_LENGTH, press } from '../../lib/pin'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { CashTotal, Cta } from '../../ui/CashPad'
import { Icon } from '../../ui/Icon'
import { PinPad } from '../../ui/PinPad'
import { Title } from '../../ui/Title'

const REASONS = ['Glace', 'Transport', 'Monnaie apportée', 'Autre']
type Move = { clientId: string; amountCents: number; reason: string; approverPin?: string }

/** Cash in or out of the drawer without a sale. Each has a reason; without the right, a manager types their PIN here. */
export default function MoveCash() {
  const c = useColors()
  const { shift } = useSession()
  const drawer = useDrawer().data?.shift
  const rights = useRights().data?.rights
  const [out, setOut] = useState(true)
  const [gourdes, setGourdes] = useState(0)
  const [chosen, setChosen] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [asking, setAsking] = useState(false) // the manager's PIN
  const [pin, setPin] = useState('')
  const idFor = useSendOnce()
  const move = useDrawerChange<Move, Drawer>(`/shifts/${drawer?.id}/movements`, 'move')
  if (!shift || !drawer) return null

  const reason = (chosen === 'Autre' ? other : (chosen ?? '')).trim()
  const needsBoss = asking || (rights !== undefined && !rights.includes('cash'))
  const send = (approverPin?: string) => {
    const body = { amountCents: out ? -gourdes * 100 : gourdes * 100, reason }
    move.mutate(
      { clientId: idFor(body), ...body, ...(approverPin && { approverPin }) },
      {
        onSuccess: () => router.back(),
        onError: (error) => error instanceof ApiError && error.code === 'approval_required' && setAsking(true),
        onSettled: () => setPin(''),
      },
    )
  }
  const firstName = shift.seller.fullName.trim().split(/\s+/)[0]

  if (asking) {
    const onKey = (key: Parameters<typeof press>[1]) => {
      const next = press(pin, key)
      setPin(next)
      if (next.length === PIN_LENGTH && pin.length < PIN_LENGTH) send(next)
    }
    const said = move.error && !(move.error instanceof ApiError && move.error.code === 'approval_required') ? move.error.message : null
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
        <Title text="Mouvement d'argent" onBack={() => setAsking(false)} />
        <PinPad
          typed={pin}
          onKey={onKey}
          disabled={move.isPending}
          hint={
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: said ? c.danger : c.muted }]}>
              {said ?? (move.isPending ? 'Un instant…' : 'Le responsable tape son PIN.')}
            </Text>
          }
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Mouvement d'argent" />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={[styles.seg, { backgroundColor: c.surface }]}>
          {[false, true].map((way) => (
            <Pressable
              key={String(way)}
              onPress={() => setOut(way)}
              accessibilityRole="button"
              accessibilityState={{ selected: out === way }}
              style={[styles.segButton, out === way && { backgroundColor: c.strong }]}
            >
              <Text style={[styles.segText, { color: out === way ? c.onStrong : c.muted }]}>{way ? 'Sortie' : 'Entrée'}</Text>
            </Pressable>
          ))}
        </View>
        {/* ponytail: the prototype draws no pad here; the phone's number keyboard types the amount. */}
        <View>
          <CashTotal label={out ? 'Sort du tiroir' : 'Entre dans le tiroir'} gourdes={gourdes} out={out} />
          <TextInput
            value={gourdes ? String(gourdes) : ''}
            onChangeText={(text) => setGourdes(Math.min(9_999_999, Number(text.replace(/\D/g, '')) || 0))}
            keyboardType="number-pad"
            accessibilityLabel="Montant"
            caretHidden
            style={styles.typing}
          />
        </View>
        <View style={styles.reasons}>
          {REASONS.map((r) => (
            <Pressable
              key={r}
              onPress={() => setChosen(r)}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen === r }}
              style={[styles.reason, { backgroundColor: chosen === r ? c.strong : c.surface }]}
            >
              <Text style={[styles.reasonText, { color: chosen === r ? c.onStrong : c.muted }]}>{r}</Text>
            </Pressable>
          ))}
        </View>
        {chosen === 'Autre' && (
          <TextInput
            value={other}
            onChangeText={setOther}
            maxLength={200}
            autoFocus
            placeholder="Le motif"
            placeholderTextColor={c.muted}
            accessibilityLabel="Le motif"
            style={[styles.other, { backgroundColor: c.surface, color: c.text }]}
          />
        )}
        {needsBoss && (
          <View style={[styles.boss, { backgroundColor: c.tint }]}>
            <Icon name="user" color={c.onTint} />
            <Text style={[styles.bossText, { color: c.onTint }]}>
              <Text style={styles.bossTitle}>Un responsable doit autoriser{'\n'}</Text>
              {firstName} n'a pas le droit {out ? "de sortir de l'argent" : "d'ajouter de l'argent"}. Le responsable tape son PIN sur ce téléphone.
            </Text>
          </View>
        )}
        {move.error && !(move.error instanceof ApiError && move.error.code === 'approval_required') && (
          <Text accessibilityRole="alert" style={[styles.hint, { color: c.danger }]}>
            {move.error.message}
          </Text>
        )}
      </ScrollView>
      <Cta
        label={move.isPending ? 'Enregistrement…' : out ? 'Enregistrer la sortie' : "Enregistrer l'entrée"}
        onPress={() => (needsBoss ? setAsking(true) : send())}
        disabled={!gourdes || !reason || move.isPending}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  seg: { flexDirection: 'row', marginHorizontal: 20, marginTop: 14, padding: 5, borderRadius: 18 },
  segButton: { flex: 1, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  segText: { fontFamily: font.bold, fontSize: 16 },
  // Over the card, unseen: a touch on the amount opens the number keyboard.
  typing: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 18, paddingTop: 14 },
  reason: { height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center' },
  reasonText: { fontFamily: font.medium, fontSize: 14.4 },
  other: { marginHorizontal: 18, marginTop: 14, height: 50, borderRadius: 18, paddingHorizontal: 16, fontFamily: font.text, fontSize: 16 },
  boss: {
    marginHorizontal: 18,
    marginTop: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 11,
    alignItems: 'center',
  },
  bossText: { flex: 1, fontFamily: font.text, fontSize: 14.4, lineHeight: 21 },
  bossTitle: { fontFamily: font.bold },
  hint: { fontFamily: font.text, fontSize: 16, lineHeight: 23, textAlign: 'center', minHeight: 24, marginVertical: 16, paddingHorizontal: 24 },
})
