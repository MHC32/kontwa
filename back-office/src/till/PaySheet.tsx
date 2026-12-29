import { Banknote, CreditCard, Gift, Nfc, Smartphone, Wallet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type TillRight, useRight } from '../auth/rights'
import { ReadCard } from '../cards/TapZone'
import { AMOUNT } from '../catalog/inputs'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { ApiError } from '../lib/api'
import { centsToText, formatHtg, formatTime, formatWhole, parseDecimal, plural } from '../lib/format'
import type { useSendOnce } from '../lib/send-once'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import type { Seller } from './device'
import { isCut, keepSale, needsNetwork } from './offline'
import { Present, type Proof, useKnownProof } from './Present'
import {
  type Basket,
  cashDue,
  type Method,
  type Payment,
  POINT_CENTS,
  quickCash,
  type Sale,
  type SaleBody,
  saleItems,
  takenOff,
  totals,
  useApprove,
  useAskMobile,
  useIntent,
  useMethods,
  useSell,
  useUnusedIntents,
} from './till'

const ICONS = { cash: Banknote, store_card: Nfc, mobile: Smartphone, card: CreditCard, points: Gift, other: Wallet }
type Once = ReturnType<typeof useSendOnce>
type PaySheetProps = {
  basket: Basket
  saleId: string
  mobile: Once
  seller: Seller
  storeId: number
  onClose: () => void
  onSold: (sale: Sale) => void
}

type Part = { payment: Payment; name: string; cents: number }
const ONCE = new Set<Method['kind']>(['store_card', 'points']) // the API takes one card, and points once, per ticket

/** The bill, paid in one go or in parts: each part is kept here, and the sale leaves when nothing is left to pay. */
export function PaySheet({ basket, saleId, mobile, seller, storeId, onClose, onSold }: PaySheetProps) {
  const methods = useMethods()
  const [method, setMethod] = useState<Method | null>(null)
  const [parts, setParts] = useState<Part[]>([])
  const sell = useSell()
  const { total } = totals(basket)
  const left = total - parts.reduce((sum, p) => sum + p.cents, 0)
  const points = basket.buyer?.points ?? 0
  const giving = useRight('discount')
  const taking = useRight('cancel')
  const [approved, setApproved] = useState(false)
  const reserved = basket.discounts.filter((d) => d.restricted)
  const reasons = [
    ...(reserved.length > 0 && giving.asksPin
      ? [{ right: 'discount' as const, why: `La remise « ${reserved.map((d) => d.name).join(', ')} »` }]
      : []),
    ...(taking.asksPin && takenOff(basket) ? [{ right: 'cancel' as const, why: 'Retirer un article déjà commandé' }] : []),
  ]
  const asksPin = reasons.length > 0
  const approval = reasons[0]?.right === 'cancel' ? taking : giving // one PIN for both
  const [cut, setCut] = useState('') // why this sale cannot be made without the network
  const known = useKnownProof(basket.buyer)
  const [proof, setProof] = useState<Proof | null>(null) // for points: the customer is at the counter
  const present = proof ?? known
  const choices = methods.data?.paymentMethods.filter(
    (m) => (m.kind !== 'points' || points > 0) && !(ONCE.has(m.kind) && parts.some((p) => p.payment.methodId === m.id)),
  )
  // Pressing again after a lost answer sends the same sale under the same id: the API never sells it twice.
  const pay = (payment: Payment, cents: number, onError?: (error: Error) => void) => {
    if (sell.isPending || !method) return
    if (cents < left) {
      setParts([...parts, { payment, name: method.name, cents }])
      setMethod(null)
      return
    }
    const all = [...parts.map((p) => p.payment), payment]
    const body: SaleBody = {
      clientId: saleId,
      items: saleItems(basket.lines),
      discountIds: basket.discounts.map((d) => d.id),
      ...(basket.note.trim() && { note: basket.note.trim() }),
      ...(basket.service && { service: basket.service }),
      ...(basket.open && { openTicket: { id: basket.open.id, version: basket.open.version } }),
      ...(basket.buyer && { customerId: basket.buyer.id }),
      // Only for points: a card's code never goes out, nor into the sales kept without network, for nothing.
      // ponytail: one PIN per sale; a reserved discount's comes after, wins, and must then also allow the points.
      ...(all.some((p) => 'points' in p) && present),
      ...(asksPin && approval.body),
      payments: all,
    }
    setCut('')
    sell.mutate(body, {
      onSuccess: onSold,
      onError: (error) => {
        onError?.(error)
        // A phone's code lives five minutes, for one sale: read it again.
        if (error instanceof ApiError && error.code === 'buyer_not_present') setProof(null)
        if (!isCut(error)) return
        const reason = needsNetwork(body)
        if (reason) return setCut(reason)
        try {
          onSold(keepSale(basket, body, methods.data?.paymentMethods ?? [], seller, storeId))
        } catch {
          setCut('Cet appareil refuse de garder la vente : attendez le réseau.')
        }
      },
    })
  }
  const taken = parts.flatMap(({ payment }) => ('intentId' in payment ? [payment.intentId] : []))
  const way = { left, pending: sell.isPending, error: cut ? new Error(cut) : sell.error, pay }
  return (
    <Sheet
      title={method?.name ?? 'Encaisser'}
      onClose={onClose}
      top={
        <>
          <p className="mt-1 font-bold font-display text-[2.2rem] tabular-nums leading-tight">{formatHtg(left)}</p>
          {parts.length > 0 && <p className="text-on-soft">restent à payer sur {formatHtg(total)}</p>}
        </>
      }
    >
      <div className="flex flex-1 flex-col gap-5 px-7 py-6">
        {parts.length > 0 && (
          <ul aria-label="Déjà payé" className="rounded-[14px] bg-success-soft px-5 text-success">
            {parts.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two parts may be the same amount on the same method
              <li key={i} className="flex items-center justify-between gap-4 py-3">
                <span className="font-semibold">
                  {p.name} : {formatHtg(p.cents)}
                </span>
                {/* Money already taken from a phone cannot be taken off the list: it waits for its ticket. */}
                {!('intentId' in p.payment) && !sell.isPending && (
                  <button
                    type="button"
                    aria-label={`Retirer ${p.name}`}
                    onClick={() => {
                      sell.reset()
                      setParts(parts.filter((other) => other !== p))
                      setMethod(null)
                    }}
                    className="font-semibold underline underline-offset-3"
                  >
                    Retirer
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {asksPin && !approved ? (
          <Approval reasons={reasons} approval={approval} onApproved={() => setApproved(true)} />
        ) : !method ? (
          <>
            {methods.error && <Alert>{methods.error.message}</Alert>}
            {methods.isPending && <Loading>Chargement…</Loading>}
            <ul className="grid gap-3">
              {choices?.map((m) => {
                const Icon = ICONS[m.kind]
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => setMethod(m)}
                      className="flex w-full items-center gap-4 rounded-[14px] border-2 border-border px-5 py-4 text-left font-bold text-lg hover:border-strong"
                    >
                      <Icon className="size-7 text-link" aria-hidden="true" />
                      {m.name}
                      {m.kind === 'points' && <span className="ml-auto font-normal text-base text-muted">{formatWhole(points * POINT_CENTS)}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
            <p className="text-muted">
              Le client paie en deux fois ? Commencez par la carte, le téléphone ou les points, et finissez par les espèces.
            </p>
          </>
        ) : (
          <>
            {method.kind === 'cash' && <Cash method={method} {...way} />}
            {method.kind === 'store_card' && <StoreCardWay method={method} {...way} />}
            {method.kind === 'mobile' && (
              <Mobile method={method} saleId={saleId} once={mobile} phone={basket.buyer?.phone ?? ''} taken={taken} {...way} />
            )}
            {method.kind === 'points' &&
              basket.buyer &&
              (present ? (
                <Points method={method} has={points} {...way} />
              ) : (
                <>
                  <Present buyer={basket.buyer} why="Pour payer avec ses points" onProof={setProof} />
                  {way.error && <Alert>{way.error.message}</Alert>}
                </>
              ))}
            {(method.kind === 'card' || method.kind === 'other') && <Other method={method} {...way} />}
            <Button
              disabled={sell.isPending}
              onClick={() => {
                sell.reset()
                setMethod(null)
              }}
            >
              Autre moyen de paiement
            </Button>
          </>
        )}
      </div>
    </Sheet>
  )
}

/** Before the choice of payment: a wrong PIN must show while the customer still has their money. */
type ApprovalProps = { reasons: Array<{ right: TillRight; why: string }>; approval: ReturnType<typeof useRight>; onApproved: () => void }

function Approval({ reasons, approval, onApproved }: ApprovalProps) {
  const approve = useApprove()
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const { approverPin: pin } = approval.body
        if (pin && approval.ready && !approve.isPending) approve.mutate({ rights: reasons.map((r) => r.right), pin }, { onSuccess: onApproved })
      }}
      className="grid gap-5"
    >
      {reasons.map((r) => (
        <p key={r.right}>{r.why} demande l’accord d’un responsable.</p>
      ))}
      {approval.field}
      {approve.error && <Alert>{approve.error.message}</Alert>}
      <Button type="submit" variant="main" pending={approve.isPending} disabled={!approval.ready} className="py-4! text-lg">
        Autoriser
      </Button>
    </form>
  )
}

type WayProps = {
  method: Method
  left: number
  pending: boolean
  error: Error | null
  pay: (payment: Payment, cents: number, onError?: (error: Error) => void) => void
}

/** How much goes on this payment: all that is left, unless the customer wants to pay the rest another way. */
function usePart(left: number) {
  const [text, setText] = useState(centsToText(left))
  const typed = parseDecimal(text, 2)
  const cents = typed && typed <= left ? typed : null
  const field = (
    <Field
      label="Montant (HTG)"
      hint={
        cents === null
          ? `Entre 0,01 et ${formatHtg(left)}.`
          : cents < left
            ? `Il restera ${formatHtg(left - cents)} à payer autrement.`
            : 'Baissez-le si le client paie le reste autrement.'
      }
    >
      <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={`${fieldClass} text-2xl`} />
    </Field>
  )
  return { cents, field }
}

/** A sale sent twice with another payment: the first one went through, only its answer was lost. */
const Refusal = ({ error }: { error: Error | null }) =>
  error && (
    <Alert>
      {error instanceof ApiError && error.code === 'client_id_reused'
        ? 'Cette vente est déjà enregistrée, avec un autre paiement. Videz le panier et vérifiez le ticket.'
        : error.message}
    </Alert>
  )

function Cash({ method, left, pending, error, pay }: WayProps) {
  const due = cashDue(left, method)
  const [text, setText] = useState('')
  const given = parseDecimal(text, 2)
  const enough = given !== null && given >= due
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (enough) pay({ methodId: method.id, tenderedCents: given }, left)
      }}
      className="grid gap-5"
    >
      {due !== left && <p className="font-semibold">À prendre en espèces : {formatHtg(due)}</p>}
      <fieldset className="grid grid-cols-2 gap-3">
        <legend className="mb-2 font-semibold">Le client donne</legend>
        {quickCash(due).map((cents) => (
          <Button
            key={cents}
            disabled={pending}
            onClick={() => pay({ methodId: method.id, tenderedCents: cents }, left)}
            className="py-4! tabular-nums"
          >
            {formatHtg(cents)}
          </Button>
        ))}
      </fieldset>
      <Field label="Autre montant (HTG)">
        <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={`${fieldClass} text-2xl`} />
      </Field>
      {given !== null && (
        <p role="status" className="flex items-baseline justify-between gap-4">
          {enough ? 'À rendre' : 'Il manque'}
          <strong className="font-display text-2xl tabular-nums">{formatHtg(Math.abs(given - due))}</strong>
        </p>
      )}
      <Refusal error={error} />
      <Button type="submit" variant="main" pending={pending} disabled={!enough} className="py-4! text-lg">
        Valider la vente
      </Button>
    </form>
  )
}

function StoreCardWay({ method, left, pending, error, pay }: WayProps) {
  const [token, setToken] = useState<string | null>(null) // kept while the customer types the PIN
  const [pin, setPin] = useState('')
  const { cents, field } = usePart(left)
  const charge = (cardToken: string, typed?: string) =>
    cents !== null &&
    pay({ methodId: method.id, amountCents: cents, cardToken, ...(typed && { pin: typed }) }, cents, (refused) => {
      setPin('')
      // The API decides when a PIN is needed. Any refusal but a wrong PIN starts again from the tap.
      const asksPin = refused instanceof ApiError && (refused.code === 'card_pin_required' || refused.code === 'card_pin_invalid')
      setToken(asksPin ? cardToken : null)
    })
  // The card is charged with the last payment, when the customer has put it away: their PIN is asked now.
  const tap = (tapped: string) => (cents === left ? charge(tapped) : setToken(tapped))
  const shown = error instanceof ApiError && error.code === 'card_pin_required' ? null : error
  if (pending) return <Loading className="py-10 text-center">Paiement en cours…</Loading>
  if (token === null) {
    return (
      <>
        {field}
        <Refusal error={shown} />
        <ReadCard disabled={cents === null} onToken={tap} />
      </>
    )
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        charge(token, pin)
      }}
      className="grid gap-5"
    >
      <Refusal error={shown} />
      <Field label="PIN de la carte" hint="Tournez l’écran vers le client : lui seul tape son PIN.">
        <input
          {...PIN_INPUT}
          type="password"
          required
          // biome-ignore lint/a11y/noAutofocus: the only thing to do on this step
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          className={`${fieldClass} text-center text-3xl tracking-[.5em]`}
        />
      </Field>
      <Button type="submit" variant="main" disabled={pin.length !== 4} className="py-4! text-lg">
        Payer {formatHtg(cents ?? left)}
      </Button>
    </form>
  )
}

/** One point pays one gourde. The customer says how many; the rest is paid another way. */
function Points({ method, has, left, pending, error, pay }: WayProps & { has: number }) {
  const most = Math.min(has, Math.floor(left / POINT_CENTS))
  const [text, setText] = useState(String(most))
  const points = /^\d{1,7}$/.test(text.trim()) ? Number(text) : 0
  const good = points > 0 && points <= most
  const rest = left - points * POINT_CENTS
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (good) pay({ methodId: method.id, points }, points * POINT_CENTS)
      }}
      className="grid gap-5"
    >
      <p>
        Ce client a <strong>{plural(has, 'point')}</strong>. Un point vaut 1 HTG.
      </p>
      <Field
        label="Points à utiliser"
        hint={!good ? `De 1 à ${formatWhole(most * POINT_CENTS)}.` : rest > 0 ? `Il restera ${formatHtg(rest)} à payer autrement.` : undefined}
      >
        <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} className={`${fieldClass} text-2xl`} />
      </Field>
      <Refusal error={error} />
      <Button type="submit" variant="main" pending={pending} disabled={!good} className="py-4! text-lg">
        Utiliser ces points
      </Button>
    </form>
  )
}

/** Payment first, ticket second: the customer confirms on their phone, then the sale is recorded by itself. */
function Mobile({
  method,
  saleId,
  once,
  phone: known,
  taken,
  left,
  pending,
  error,
  pay,
}: WayProps & { saleId: string; once: Once; phone: string; taken: number[] }) {
  const [phone, setPhone] = useState(known)
  const { cents, field } = usePart(left)
  const asked = useRef(left) // what the customer is confirming, whatever the box says since
  const ask = useAskMobile()
  const intent = useIntent(ask.data?.id)
  const unused = useUnusedIntents(method.id)
  const status = intent.data?.status ?? ask.data?.status
  const late = unused.data?.intents.filter((i) => i.amountCents <= left && i.id !== ask.data?.id && !taken.includes(i.id)) ?? []
  const finish = (intentId: number, amount: number) => pay({ methodId: method.id, intentId }, amount)

  const accepted = status === 'accepted' ? ask.data?.id : undefined
  const recorded = useRef<number>(undefined)
  useEffect(() => {
    if (accepted === undefined || recorded.current === accepted) return
    recorded.current = accepted
    finish(accepted, asked.current)
  })

  const request = () => {
    if (status === 'declined') once.renew() // the same request would only bring back the same refusal
    if (cents === null) return
    asked.current = cents
    // `taken`: a second part of the same amount is another request, not the money already counted.
    const body = { methodId: method.id, amountCents: cents, ...(method.asksPhone && { phone }) }
    ask.mutate({ clientId: once.idFor({ saleId, taken, ...body }), ...body })
  }
  if (status === 'pending') {
    return (
      <section className="grid justify-items-center gap-3 rounded-[18px] bg-wall px-5 py-9 text-center text-on-wall">
        <Smartphone className="size-12 motion-safe:animate-pulse" aria-hidden="true" />
        <p role="status" className="font-bold font-display text-xl">
          Le client confirme sur son téléphone
        </p>
        <p className="text-on-soft">La vente s’enregistre toute seule dès que l’argent est reçu. Ne donnez rien avant.</p>
        {intent.error && <Alert>{intent.error.message}</Alert>}
      </section>
    )
  }
  if (accepted !== undefined) {
    return (
      <>
        <p role="status" className="rounded-[10px] bg-success-soft px-4 py-3.5 font-semibold text-success">
          Argent reçu. {pending && 'Enregistrement de la vente…'}
        </p>
        <Refusal error={error} />
        {error && (
          <Button variant="main" onClick={() => finish(accepted, asked.current)}>
            Enregistrer la vente
          </Button>
        )}
      </>
    )
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!ask.isPending) request()
      }}
      className="grid gap-5"
    >
      {late.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-warning-soft p-4 text-warning">
          <p className="font-semibold">
            {formatHtg(i.amountCents)} reçus à {formatTime(i.createdAt)}, sans ticket.
          </p>
          <Button disabled={pending} onClick={() => finish(i.id, i.amountCents)} className="text-text">
            C’est ce client
          </Button>
        </div>
      ))}
      {status === 'declined' && <Alert>Paiement refusé. Rien n’a été vendu.</Alert>}
      {field}
      {method.asksPhone && (
        <Field label={`Numéro ${method.name} du client`}>
          <input
            type="tel"
            required
            maxLength={30}
            placeholder="3700 0000"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={`${fieldClass} text-2xl`}
          />
        </Field>
      )}
      <Refusal error={ask.error ?? error} />
      <Button type="submit" variant="main" pending={ask.isPending} disabled={cents === null} className="py-4! text-lg">
        {status === 'declined' ? 'Demander encore' : `Demander ${formatHtg(cents ?? left)}`}
      </Button>
    </form>
  )
}

function Other({ method, left, pending, error, pay }: WayProps) {
  const { cents, field } = usePart(left)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (cents !== null) pay({ methodId: method.id, amountCents: cents }, cents)
      }}
      className="grid gap-5"
    >
      {field}
      <p className="text-muted">Encaissez d’abord {formatHtg(cents ?? left)} avec votre appareil, puis validez ici.</p>
      <Refusal error={error} />
      <Button type="submit" variant="main" pending={pending} disabled={cents === null} className="py-4! text-lg">
        L’argent est reçu
      </Button>
    </form>
  )
}
