import { useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatHtg, formatPhone, formatTime } from '../../../../shared/money'
import { ApiError } from '../../lib/api'
import { type MobilePart, useBasket } from '../../lib/basket'
import {
  isMonCashNumber,
  mobileError,
  ownerFix,
  spacedNumber,
  useAskMobile,
  useCancelMobile,
  useIntent,
  useUnusedIntents,
  WHOLE_ONLY,
  waitUntil,
} from '../../lib/mobile'
import { isCut } from '../../lib/offline'
import { usePay } from '../../lib/pay'
import { useSession } from '../../lib/session'
import { type Colors, font, useColors } from '../../lib/theme'
import { CashTotal, Cta, Keys, LineCta } from '../../ui/CashPad'
import { Halo } from '../../ui/Halo'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'
import { Wave } from '../../ui/Wave'

type Shown = { cents: number; phone: string; reference: string; transaction: string | null }

/** Said on screen 17 after a cancel the API never heard: the phone stopped waiting, the request did not. */
export const CANCEL_OFFLINE =
  'Pas de réseau : la demande n’a pas pu être annulée, le téléphone arrête seulement d’attendre. Si le client paie quand même, l’argent apparaîtra au prochain paiement MonCash.'

/**
 * MonCash, screens 17 and 18: the customer's number on the pad, then the wait for their answer. The money comes first,
 * the ticket after: alone, the sale is recorded as soon as MonCash accepts. `montant` (cents): a share of the bill,
 * asked from screen 19, which records it with the rest. `demande`: a request already sent, to watch again.
 */
export default function MonCash() {
  const c = useColors()
  const params = useLocalSearchParams<{ montant?: string; demande?: string }>()
  const split = params.montant !== undefined
  const { start } = useSession()
  const { saleId, parts, addPart, dropPart, settle, askId, renewAsk } = useBasket()
  const { left, method, send } = usePay()
  const moncash = method('mobile')
  const [digits, setDigits] = useState('')
  const [watching, setWatching] = useState(params.demande ? Number(params.demande) : undefined)
  const [ended, setEnded] = useState<'declined' | 'expired' | null>(null)
  const [sold, setSold] = useState(false)
  const [failure, setFailure] = useState<Error | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const ask = useAskMobile()
  const cancelling = useCancelMobile()
  const queryClient = useQueryClient()
  const part = parts.find((p): p is MobilePart => p.kind === 'mobile' && p.intentId === watching)
  const intent = useIntent(part?.status === 'pending' ? part.intentId : undefined)
  const now = useNow(part?.status === 'pending')
  // What the screen shows of the request: still there once the sale is recorded and the basket emptied.
  const shown = useRef<Shown | null>(null)
  if (part) shown.current = { cents: part.cents, phone: part.phone, reference: part.reference, transaction: part.transactionId ?? null }
  const amount = split ? Number(params.montant) : left
  const taken = parts.flatMap((p) => (p.kind === 'mobile' ? [p.intentId] : []))
  const unused = useUnusedIntents(part ? undefined : moncash?.id)
  // Paid to this shop after a seller stopped waiting, never on a ticket: the seller says whether it is this customer.
  const late = unused.data?.intents.filter((i) => i.amountCents <= amount && !taken.includes(i.id)) ?? []

  const signedOut = (error: unknown) => {
    if (!(error instanceof ApiError && error.status === 401)) return false
    start(null)
    router.replace('/vendeur/pin')
    return true
  }
  // Each answer of the API goes into the basket, where screen 19 reads it too.
  const answer = intent.data
  const id = part?.intentId
  useEffect(() => {
    if (id !== undefined && answer) settle(id, answer.status, answer.transactionId)
  }, [id, answer, settle])
  useEffect(() => {
    if (part?.status !== 'declined' && part?.status !== 'cancelled') return
    dropPart(part)
    renewAsk() // the same request would only bring back the same answer
    if (part.status === 'declined') setEnded('declined')
    else setWatching(undefined) // cancelled: back to the number
  }, [part, dropPart, renewAsk])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signedOut` changes at each render, the error does not
  useEffect(() => void signedOut(intent.error), [intent.error])

  // Time is up: one last question, since the customer may have just confirmed. Never "not paid": MonCash says no such thing.
  const closing = useRef<number>(undefined)
  const timeUp = part?.status === 'pending' && now >= part.until
  useEffect(() => {
    // Keyed by the end, not the request: the same request asked again has a new one.
    if (!timeUp || !part || closing.current === part.until) return
    closing.current = part.until
    intent.refetch().then(({ data }) => {
      if (data?.status !== 'pending') return
      dropPart(part)
      setEnded('expired')
    })
  }, [timeUp, part, intent, dropPart])

  // When it pays all that is left, the sale is recorded once the money is there; otherwise the rest is paid on the
  // screen before. Once: the answer is read every three seconds.
  const recorded = useRef<number>(undefined)
  const record = () => {
    setFailure(null)
    send([], setFailure, undefined, () => setSold(true))
  }
  const closes = left === 0 && !parts.some((p) => p.kind === 'cash')
  useEffect(() => {
    if (!closes || part?.status !== 'accepted' || recorded.current === part.intentId) return
    recorded.current = part.intentId
    record()
  })

  // The API answers `cancelled`, or `accepted` when the customer paid in the meantime: money received, and the sale goes
  // on as with any yes. Both go through the basket, as the polled answers do, so the sale is recorded once.
  const cancel = async () => {
    if (!part || cancelling.isPending) return
    try {
      const got = await cancelling.mutateAsync(part.intentId)
      settle(got.id, got.status, got.transactionId)
    } catch (error) {
      if (signedOut(error)) return
      // Not cancelled on the API's side: the request stays open, and a payment confirmed later comes back as unused.
      // The same request is asked again, if asked, so the customer is never asked twice.
      dropPart(part)
      setWatching(undefined)
      setNotice(isCut(error) ? CANCEL_OFFLINE : mobileError(error as Error))
    }
  }

  const problem = !moncash
    ? 'MonCash n’est pas proposé dans ce magasin.'
    : amount <= 0
      ? 'Rien à payer par MonCash.'
      : amount % 100
        ? WHOLE_ONLY
        : moncash.asksPhone && digits.length === 8 && !isMonCashNumber(digits)
          ? 'Ce n’est pas un numéro haïtien : il commence par 2, 3, 4 ou 5.'
          : null
  const ready = !problem && (!moncash?.asksPhone || isMonCashNumber(digits))
  const request = (again = true) => {
    if (!moncash || !ready || ask.isPending) return
    setNotice(null)
    const body = { methodId: moncash.id, amountCents: amount, ...(digits && { phone: digits }) }
    // `taken`: a second share of the same amount is another request, not the money already counted.
    ask.mutate(
      { clientId: askId({ saleId, taken, ...body }), ...body },
      {
        onSuccess: (got) => {
          // A cancel that reached the API but lost its answer: that request is over, the customer gets a new one.
          if (got.status === 'cancelled') {
            renewAsk()
            if (again) request(false)
            return
          }
          setEnded(null)
          setWatching(got.id)
          addPart({
            kind: 'mobile',
            methodId: moncash.id,
            intentId: got.id,
            cents: got.amountCents,
            phone: digits,
            reference: got.providerRef,
            status: got.status,
            until: waitUntil(got.expiresAt),
            transactionId: got.transactionId ?? null,
          })
        },
        onError: (error) => {
          if (signedOut(error)) return
          // Refused keys close that request (declined): once the owner has fixed them, it is another one.
          if (error instanceof ApiError && error.code === 'moncash_keys_refused') renewAsk()
          // The owner cut MonCash: the button leaves this till as it left /payment-methods.
          if (error instanceof ApiError && error.code === 'moncash_not_connected')
            void queryClient.invalidateQueries({ queryKey: ['payment-methods'] })
        },
      },
    )
  }
  const takeLate = (i: (typeof late)[number]) => {
    if (!moncash) return
    setEnded(null)
    setWatching(i.id)
    addPart({
      kind: 'mobile',
      methodId: moncash.id,
      intentId: i.id,
      cents: i.amountCents,
      phone: '',
      reference: i.providerRef,
      status: 'accepted',
      until: 0,
      transactionId: i.transactionId ?? null,
    })
  }
  const toReceipt = () => {
    router.dismissTo('/vendeur')
    router.push('/vendeur/recu')
  }

  const view = shown.current
  if (ended && view) {
    const declined = ended === 'declined'
    return (
      <Wait c={c}>
        <View style={[styles.warn, { backgroundColor: c.mango }]}>
          <Text style={[styles.warnText, { color: c.onMango }]}>!</Text>
        </View>
        <Text style={[styles.title, styles.below, { color: c.text }]} accessibilityRole="header">
          {declined ? 'MonCash a refusé' : 'Pas de réponse de MonCash'}
        </Text>
        <Text style={[styles.lead, { color: c.muted }]}>
          {declined
            ? `Rien n’a été payé. Le client peut réessayer, ou payer ${formatHtg(view.cents)} autrement.`
            : 'Le client n’a pas confirmé à temps. S’il confirme plus tard, l’argent apparaîtra au prochain paiement MonCash : rien ne sera perdu.'}
        </Text>
        <LineCta label="Changer de paiement" onPress={() => router.back()} above />
        <Cta label="Demander encore" onPress={() => setEnded(null)} />
      </Wait>
    )
  }
  if (view && (sold || part?.status === 'accepted')) {
    return (
      <Wait c={c}>
        <View style={[styles.check, styles.checkPlace]}>
          <Icon name="check" color="#fff" size={34} weight={3} />
        </View>
        <Text style={[styles.title, styles.below, { color: c.text }]} accessibilityRole="header">
          MonCash a accepté
        </Text>
        <Text style={[styles.lead, { color: c.muted }]}>{formatHtg(view.cents)} reçus sur le compte du magasin.</Text>
        {/* MonCash's own number once it gives one; the simulator, and an older API, give only the request's reference. */}
        <View style={[styles.state, { backgroundColor: c.surface }]}>
          <View style={[styles.dot, { backgroundColor: '#3fb27f' }]} />
          <Text style={[styles.stateText, { color: c.text }]}>
            {view.transaction ? `Transaction ${view.transaction}` : `Référence ${view.reference}`}
          </Text>
        </View>
        {failure && (
          <Text accessibilityRole="alert" style={[styles.lead, styles.error, { color: c.danger }]}>
            {failure.message}
          </Text>
        )}
        {!closes && !sold ? (
          <LineCta label="Retour au paiement" onPress={() => router.back()} />
        ) : sold ? (
          <LineCta label="Voir le reçu" onPress={toReceipt} />
        ) : failure ? (
          <LineCta label="Enregistrer la vente" onPress={record} />
        ) : (
          <LineCta label="Enregistrement de la vente…" onPress={() => {}} disabled />
        )}
      </Wait>
    )
  }
  if (part && view) {
    // The keys can stop working while the customer confirms: checking the request then fails, and only the owner can fix it.
    const stuck = ownerFix(intent.error)
    const seconds = Math.max(0, Math.ceil((part.until - now) / 1000))
    return (
      <Wait c={c}>
        <Text style={[styles.small, { color: c.muted }]}>MonCash{view.phone ? `, ${formatPhone(`+509${view.phone}`)}` : ''}</Text>
        <Text style={[styles.total, { color: c.text }]}>{formatHtg(view.cents)}</Text>
        <Wave phone />
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
          Le client confirme
        </Text>
        <Text style={[styles.lead, { color: c.muted }]}>Il a reçu la demande sur son téléphone. Il tape son code MonCash.</Text>
        <Text style={[styles.clock, { color: c.muted }]} accessibilityLabel={`Encore ${Math.ceil(seconds / 60)} minutes au plus`}>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </Text>
        {stuck && (
          <Text accessibilityRole="alert" style={[styles.lead, styles.error, { color: c.danger }]}>
            {stuck}
          </Text>
        )}
        <LineCta label="Annuler la demande" onPress={cancel} disabled={cancelling.isPending} />
      </Wait>
    )
  }

  const typing = (key: string) => setDigits((now) => (key === 'del' ? now.slice(0, -1) : (now + key).slice(0, 8)))
  // The owner's fix first: once MonCash is cut, the method is gone and `problem` alone would hide why.
  const said = ownerFix(ask.error) ?? problem ?? (ask.error ? mobileError(ask.error) : notice)
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="MonCash" />
      <ScrollView contentContainerStyle={styles.body}>
        <CashTotal label="À payer par MonCash" gourdes={Math.max(0, amount) / 100} />
        <View style={[styles.tel, { backgroundColor: c.surface }]} accessibilityLabel={`Numéro MonCash du client : +509 ${spacedNumber(digits)}`}>
          <Text style={[styles.prefix, { color: c.muted }]}>+509</Text>
          {digits !== '' && <Text style={[styles.digits, { color: c.text }]}>{spacedNumber(digits)}</Text>}
          <View style={[styles.caret, { backgroundColor: c.strong }]} />
        </View>
        <Text style={[styles.note, { color: c.muted }]}>Le numéro MonCash du client. Il reçoit la demande sur son téléphone.</Text>
        {late.map((i) => (
          <View key={i.id} style={[styles.late, { backgroundColor: c.tint }]}>
            <Text style={[styles.lateText, { color: c.onTint }]}>
              {formatHtg(i.amountCents)} reçus à {formatTime(i.createdAt)}, sans ticket.
            </Text>
            <Pressable onPress={() => takeLate(i)} accessibilityRole="button" style={[styles.lateButton, { backgroundColor: c.surface }]}>
              <Text style={[styles.lateButtonText, { color: c.text }]}>C’est ce client</Text>
            </Pressable>
          </View>
        ))}
        <Keys onKey={typing} last={null} />
        {said && (
          <Text accessibilityRole="alert" style={[styles.problem, { color: c.danger }]}>
            {said}
          </Text>
        )}
      </ScrollView>
      <Cta
        label={ask.isPending ? 'Envoi de la demande…' : 'Envoyer la demande MonCash'}
        onPress={() => request()}
        disabled={!ready || ask.isPending}
      />
    </SafeAreaView>
  )
}

/** Screen 18's frame: the halo, the column in the middle, room at the bottom for the buttons. */
function Wait({ children, c }: { children: ReactNode; c: Colors }) {
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Halo />
      <SafeAreaView style={styles.screen}>
        <View style={styles.tap}>{children}</View>
      </SafeAreaView>
    </View>
  )
}

/** The time now, again each second while `on`: the countdown follows the clock, not a counter Android may freeze. */
function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingBottom: 110 },
  tel: {
    marginHorizontal: 18,
    marginTop: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  prefix: { fontFamily: font.medium, fontSize: 13.3 },
  digits: { fontFamily: font.display, fontSize: 24, letterSpacing: 0.48, fontVariant: ['tabular-nums'] },
  caret: { width: 2, height: 26 },
  note: { marginHorizontal: 22, marginTop: 8, fontFamily: font.text, fontSize: 14.1, lineHeight: 20.4 },
  late: { marginHorizontal: 18, marginTop: 12, padding: 12, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 10 },
  lateText: { flex: 1, fontFamily: font.medium, fontSize: 14.4 },
  lateButton: { height: 40, paddingHorizontal: 13, borderRadius: 13, justifyContent: 'center' },
  lateButtonText: { fontFamily: font.bold, fontSize: 14.4 },
  problem: { fontFamily: font.text, fontSize: 15, textAlign: 'center', marginTop: 14, paddingHorizontal: 18 },
  tap: { flex: 1, alignItems: 'center', paddingTop: 30, paddingHorizontal: 22 },
  small: { fontFamily: font.text, fontSize: 16 },
  total: { fontFamily: font.display, fontSize: 40, lineHeight: 44, letterSpacing: -0.6, fontVariant: ['tabular-nums'] },
  title: { fontFamily: font.display, fontSize: 24, marginTop: 8, marginBottom: 6, letterSpacing: -0.36, textAlign: 'center' },
  below: { marginTop: 18 },
  lead: { fontFamily: font.text, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 260 },
  error: { marginTop: 14 },
  clock: { marginTop: 14, fontFamily: font.monoBold, fontSize: 18.4, fontVariant: ['tabular-nums'] },
  check: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#3fb27f', alignItems: 'center', justifyContent: 'center' },
  checkPlace: { marginTop: 60 },
  warn: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginTop: 60 },
  warnText: { fontFamily: font.display, fontSize: 30.4 },
  state: { marginTop: 18, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 15, borderRadius: 16 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  stateText: { fontFamily: font.medium, fontSize: 14.7 },
})
