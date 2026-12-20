import { Banknote, CreditCard, Nfc, Smartphone, Wallet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRight } from '../auth/rights'
import { ReadCard } from '../cards/TapZone'
import { AMOUNT } from '../catalog/inputs'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { ApiError } from '../lib/api'
import { formatHtg, formatTime, parseDecimal } from '../lib/format'
import type { useSendOnce } from '../lib/send-once'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import {
  type Basket,
  cashDue,
  type Method,
  type Payment,
  quickCash,
  type Sale,
  saleItems,
  totals,
  useApprove,
  useAskMobile,
  useIntent,
  useMethods,
  useSell,
  useUnusedIntents,
} from './till'

const ICONS = { cash: Banknote, store_card: Nfc, mobile: Smartphone, card: CreditCard, other: Wallet }
type Once = ReturnType<typeof useSendOnce>
type PaySheetProps = { basket: Basket; saleId: string; mobile: Once; onClose: () => void; onSold: (sale: Sale) => void }

// ponytail: one way to pay per sale. The API already splits a bill; add it here when shops ask.
export function PaySheet({ basket, saleId, mobile, onClose, onSold }: PaySheetProps) {
  const methods = useMethods()
  const [method, setMethod] = useState<Method | null>(null)
  const sell = useSell()
  const { total } = totals(basket)
  const approval = useRight('discount')
  const [approved, setApproved] = useState(false)
  const asksPin = !!basket.discount?.restricted && approval.asksPin
  // Pressing again after a lost answer sends the same sale under the same id: the API never sells it twice.
  const pay = (payment: Payment, onError?: (error: Error) => void) => {
    if (sell.isPending) return
    sell.mutate(
      {
        clientId: saleId,
        items: saleItems(basket.lines),
        ...(basket.discount && { discountId: basket.discount.id }),
        ...(basket.buyer && { customerId: basket.buyer.id }),
        ...(asksPin && approval.body),
        payments: [payment],
      },
      { onSuccess: onSold, ...(onError && { onError }) },
    )
  }
  const way = { total, pending: sell.isPending, error: sell.error, pay }
  return (
    <Sheet
      title={method?.name ?? 'Encaisser'}
      onClose={onClose}
      top={<p className="mt-1 font-bold font-display text-[2.2rem] tabular-nums leading-tight">{formatHtg(total)}</p>}
    >
      <div className="flex flex-1 flex-col gap-5 px-7 py-6">
        {asksPin && !approved ? (
          <Approval name={basket.discount?.name ?? ''} approval={approval} onApproved={() => setApproved(true)} />
        ) : !method ? (
          <>
            {methods.error && <Alert>{methods.error.message}</Alert>}
            {methods.isPending && <Loading>Chargement…</Loading>}
            <ul className="grid gap-3">
              {methods.data?.paymentMethods.map((m) => {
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
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <>
            {method.kind === 'cash' && <Cash method={method} {...way} />}
            {method.kind === 'store_card' && <StoreCardWay method={method} {...way} />}
            {method.kind === 'mobile' && <Mobile method={method} saleId={saleId} once={mobile} phone={basket.buyer?.phone ?? ''} {...way} />}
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
function Approval({ name, approval, onApproved }: { name: string; approval: ReturnType<typeof useRight>; onApproved: () => void }) {
  const approve = useApprove()
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const { approverPin: pin } = approval.body
        if (pin && approval.ready && !approve.isPending) approve.mutate({ right: 'discount', pin }, { onSuccess: onApproved })
      }}
      className="grid gap-5"
    >
      <p>La remise « {name} » demande l’accord d’un responsable.</p>
      {approval.field}
      {approve.error && <Alert>{approve.error.message}</Alert>}
      <Button type="submit" variant="main" pending={approve.isPending} disabled={!approval.ready} className="py-4! text-lg">
        Autoriser la remise
      </Button>
    </form>
  )
}

type WayProps = {
  method: Method
  total: number
  pending: boolean
  error: Error | null
  pay: (payment: Payment, onError?: (error: Error) => void) => void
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

function Cash({ method, total, pending, error, pay }: WayProps) {
  const due = cashDue(total, method)
  const [text, setText] = useState('')
  const given = parseDecimal(text, 2)
  const enough = given !== null && given >= due
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (enough) pay({ methodId: method.id, tenderedCents: given })
      }}
      className="grid gap-5"
    >
      {due !== total && <p className="font-semibold">À prendre en espèces : {formatHtg(due)}</p>}
      <fieldset className="grid grid-cols-2 gap-3">
        <legend className="mb-2 font-semibold">Le client donne</legend>
        {quickCash(due).map((cents) => (
          <Button key={cents} disabled={pending} onClick={() => pay({ methodId: method.id, tenderedCents: cents })} className="py-4! tabular-nums">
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

function StoreCardWay({ method, total, pending, error, pay }: WayProps) {
  const [token, setToken] = useState<string | null>(null) // kept while the customer types the PIN
  const [pin, setPin] = useState('')
  const charge = (cardToken: string, typed?: string) =>
    pay({ methodId: method.id, amountCents: total, cardToken, ...(typed && { pin: typed }) }, (refused) => {
      setPin('')
      // The API decides when a PIN is needed. Any refusal but a wrong PIN starts again from the tap.
      const asksPin = refused instanceof ApiError && (refused.code === 'card_pin_required' || refused.code === 'card_pin_invalid')
      setToken(asksPin ? cardToken : null)
    })
  const shown = error instanceof ApiError && error.code === 'card_pin_required' ? null : error
  if (pending) return <Loading className="py-10 text-center">Paiement en cours…</Loading>
  if (token === null) {
    return (
      <>
        <Refusal error={shown} />
        <ReadCard onToken={(tapped) => charge(tapped)} />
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
        Payer {formatHtg(total)}
      </Button>
    </form>
  )
}

/** Payment first, ticket second: the customer confirms on their phone, then the sale is recorded by itself. */
function Mobile({ method, saleId, once, phone: known, total, pending, error, pay }: WayProps & { saleId: string; once: Once; phone: string }) {
  const [phone, setPhone] = useState(known)
  const ask = useAskMobile()
  const intent = useIntent(ask.data?.id)
  const unused = useUnusedIntents(method.id)
  const status = intent.data?.status ?? ask.data?.status
  const late = unused.data?.intents.filter((i) => i.amountCents === total && i.id !== ask.data?.id) ?? []
  const finish = (intentId: number) => pay({ methodId: method.id, intentId })

  const accepted = status === 'accepted' ? ask.data?.id : undefined
  const recorded = useRef<number>(undefined)
  useEffect(() => {
    if (accepted === undefined || recorded.current === accepted) return
    recorded.current = accepted
    finish(accepted)
  })

  const request = () => {
    if (status === 'declined') once.renew() // the same request would only bring back the same refusal
    const body = { methodId: method.id, amountCents: total, ...(method.asksPhone && { phone }) }
    ask.mutate({ clientId: once.idFor({ saleId, ...body }), ...body })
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
          <Button variant="main" onClick={() => finish(accepted)}>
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
          <Button disabled={pending} onClick={() => finish(i.id)} className="text-text">
            C’est ce client
          </Button>
        </div>
      ))}
      {status === 'declined' && <Alert>Paiement refusé. Rien n’a été vendu.</Alert>}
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
      <Button type="submit" variant="main" pending={ask.isPending} className="py-4! text-lg">
        {status === 'declined' ? 'Demander encore' : `Demander ${formatHtg(total)}`}
      </Button>
    </form>
  )
}

const Other = ({ method, total, pending, error, pay }: WayProps) => (
  <>
    <p className="text-muted">Encaissez d’abord {formatHtg(total)} avec votre appareil, puis validez ici.</p>
    <Refusal error={error} />
    <Button variant="main" pending={pending} onClick={() => pay({ methodId: method.id, amountCents: total })} className="py-4! text-lg">
      L’argent est reçu
    </Button>
  </>
)
