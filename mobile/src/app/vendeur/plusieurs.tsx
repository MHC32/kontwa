import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { cashDue, POINT_CENTS } from '../../../../shared/basket'
import { formatAmount, formatHtg, plural } from '../../../../shared/money'
import { type MobilePart, type Part, useBasket } from '../../lib/basket'
import { useIntent } from '../../lib/mobile'
import { usePay } from '../../lib/pay'
import { useSession } from '../../lib/session'
import { type Colors, font, useColors } from '../../lib/theme'
import { CashPad, CashTotal, Cta } from '../../ui/CashPad'
import { Icon, type IconName } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/**
 * Screen 19: one ticket, paid in shares. Cash once, any amount; MonCash for what it leaves. The sale leaves only when
 * nothing is left to pay and MonCash has accepted, with every share in one body: the API checks the whole.
 */
export default function Split() {
  const c = useColors()
  const { shift } = useSession()
  const { lines, done, parts, addPart, dropPart, renewAsk } = useBasket()
  const { total, used, left, method, send, pending } = usePay()
  const [adding, setAdding] = useState(false)
  const [gourdes, setGourdes] = useState(0)
  const cash = method('cash')
  const moncash = method('mobile')
  const handed = parts.find((p) => p.kind === 'cash')
  const mobile = parts.filter((p): p is MobilePart => p.kind === 'mobile')
  // `left` leaves out what MonCash pays. What remains is paid in cash, rounded to the coins as the API rounds it:
  // 0,50 HTG left after MonCash is nothing to pay when the till counts by 5.
  const due = cash ? cashDue(left, cash) : left
  const rest = Math.max(0, due - (handed?.tenderedCents ?? 0))
  const change = handed ? Math.max(0, handed.tenderedCents - due) : 0
  const waiting = mobile.some((p) => p.status !== 'accepted')
  // MonCash takes whole gourdes: the cents stay with the cash, which rounds them.
  const forMonCash = Math.floor(rest / 100) * 100
  const canAdd = rest > 0 && ((!handed && !!cash) || (!!moncash && forMonCash > 0))

  useEffect(() => {
    if (lines.length === 0 && !done) router.back()
  }, [lines.length, done])
  if (!shift) return null

  const typedCents = gourdes * 100
  // A share smaller than the bill must fall on the coins: 503 HTG would be counted 505 by the API, after MonCash paid the rest.
  const odd = cash && typedCents > 0 && typedCents < due && cashDue(typedCents, cash) !== typedCents
  if (adding && cash) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
        <Title text="Part en espèces" onBack={() => setAdding(false)} />
        <ScrollView contentContainerStyle={styles.body}>
          <CashTotal label="Le client donne en espèces" gourdes={gourdes} line={`Reste à payer : ${formatHtg(rest)}`} />
          <CashPad gourdes={gourdes} onChange={setGourdes} />
          {odd && (
            <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
              La caisse compte les espèces à la monnaie près : tapez {formatHtg(cashDue(typedCents, cash))}, ou payez tout en espèces.
            </Text>
          )}
        </ScrollView>
        <Cta
          label="Ajouter la part"
          disabled={gourdes === 0 || !!odd}
          onPress={() => {
            addPart({ kind: 'cash', methodId: cash.id, tenderedCents: typedCents })
            setGourdes(0)
            setAdding(false)
          }}
        />
      </SafeAreaView>
    )
  }

  const askMonCash = () => router.push(`/vendeur/moncash?montant=${forMonCash}`)
  const add = () => {
    if (!handed && cash && moncash && forMonCash > 0) {
      return Alert.alert('Ajouter une part', `Reste à payer : ${formatHtg(rest)}`, [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Espèces', onPress: () => setAdding(true) },
        { text: 'MonCash', onPress: askMonCash },
      ])
    }
    if (!handed && cash) return setAdding(true)
    if (moncash) askMonCash()
  }
  const removing = (part: Part) => () =>
    Alert.alert('Retirer cette part ?', 'Elle ne compte plus dans ce ticket.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Retirer',
        style: 'destructive',
        onPress: () => {
          dropPart(part)
          if (part.kind === 'mobile') renewAsk() // asked again, a refused request is another one
        },
      },
    ])
  const refused = (error: Error) => Alert.alert('Vente non enregistrée', error.message)
  // Whatever MonCash leaves goes on the cash line, even 0 handed over for cents the rounding takes away.
  const validate = () => send(left > 0 && cash ? [{ methodId: cash.id, tenderedCents: handed?.tenderedCents ?? 0 }] : [], refused)
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Payer en plusieurs fois" />
      <ScrollView contentContainerStyle={styles.body}>
        <CashTotal
          label="Total du ticket"
          gourdes={total / 100}
          line={`${plural(count, 'article')}, ${shift.seller.fullName.trim().split(/\s+/)[0]}`}
        />
        <View style={styles.parts}>
          {used > 0 && <Share icon="star" name="Points" state="Reçu" ok cents={used * POINT_CENTS} c={c} />}
          {handed && (
            <Share
              icon="cash"
              name="Espèces"
              state={change ? `Reçu, ${formatHtg(change)} à rendre` : 'Reçu'}
              ok
              cents={handed.tenderedCents}
              onPress={removing(handed)}
              c={c}
            />
          )}
          {mobile.map((p) => (
            <MonCashShare key={p.intentId} part={p} onDrop={removing(p)} c={c} />
          ))}
          {canAdd && (
            <Pressable onPress={add} accessibilityRole="button" style={[styles.add, { borderColor: c.line }]}>
              <Text style={[styles.addText, { color: c.strong }]}>+ Ajouter une part</Text>
            </Pressable>
          )}
        </View>
        <View accessible accessibilityLabel={`Reste à payer : ${formatHtg(rest)}`} style={[styles.left, { backgroundColor: c.tint }]}>
          <Text style={[styles.leftLabel, { color: c.onTint }]}>Reste à payer</Text>
          <Text style={[styles.leftSum, { color: c.onTint }]}>{formatHtg(rest)}</Text>
        </View>
      </ScrollView>
      <Cta
        label={pending ? 'Enregistrement…' : waiting && rest === 0 ? 'Valider quand MonCash accepte' : 'Valider la vente'}
        onPress={validate}
        disabled={rest > 0 || waiting || pending}
      />
    </SafeAreaView>
  )
}

/** A MonCash share follows its request: the answer is read here too, the same query as screen 18. */
function MonCashShare({ part, onDrop, c }: { part: MobilePart; onDrop: () => void; c: Colors }) {
  const { settle } = useBasket()
  const answer = useIntent(part.status === 'pending' ? part.intentId : undefined).data
  useEffect(() => {
    if (answer) settle(part.intentId, answer.status, answer.transactionId)
  }, [answer, part.intentId, settle])
  const state = {
    pending: 'Le client confirme…',
    accepted: 'Accepté',
    declined: 'Refusé : touchez pour retirer',
    cancelled: 'Annulé : touchez pour retirer',
  }[part.status]
  const over = part.status === 'declined' || part.status === 'cancelled'
  // Money received waits for its ticket: it cannot be taken off. A request still open is watched on its screen.
  const onPress =
    part.status === 'accepted' ? undefined : over ? onDrop : () => router.push(`/vendeur/moncash?demande=${part.intentId}&montant=${part.cents}`)
  return <Share icon="phone" name="MonCash" state={state} ok={part.status === 'accepted'} bad={over} cents={part.cents} onPress={onPress} c={c} />
}

type ShareProps = { icon: IconName; name: string; state: string; ok?: boolean; bad?: boolean; cents: number; onPress?: () => void; c: Colors }

/** The prototype's `.part`: what paid, how it stands, how much. Green once received. */
function Share({ icon, name, state, ok = false, bad = false, cents, onPress, c }: ShareProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${name}, ${formatHtg(cents)}, ${state}`}
      style={[styles.part, { backgroundColor: c.surface }]}
    >
      <View style={[styles.icon, { backgroundColor: c.wall }]}>
        <Icon name={icon} color={ok ? c.ok : c.onWall} />
      </View>
      <View style={styles.what}>
        <Text style={[styles.name, { color: c.text }]}>{name}</Text>
        <Text style={[styles.state, ok ? { color: c.ok, fontFamily: font.bold } : { color: bad ? c.danger : c.muted }]}>{state}</Text>
      </View>
      <Text style={[styles.sum, { color: c.text }]}>{formatAmount(cents)}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  parts: { marginHorizontal: 18, marginTop: 14, gap: 8 },
  part: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 20 },
  icon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  what: { flex: 1 },
  name: { fontFamily: font.bold, fontSize: 16 },
  state: { fontFamily: font.text, fontSize: 13.4 },
  sum: { fontFamily: font.display, fontSize: 17.6, fontVariant: ['tabular-nums'] },
  add: { minHeight: 56, borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  addText: { fontFamily: font.bold, fontSize: 16 },
  left: {
    marginHorizontal: 18,
    marginTop: 12,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  leftLabel: { fontFamily: font.medium, fontSize: 16 },
  leftSum: { fontFamily: font.display, fontSize: 21.6, fontVariant: ['tabular-nums'] },
  error: { fontFamily: font.text, fontSize: 15, textAlign: 'center', marginTop: 14, paddingHorizontal: 18 },
})
