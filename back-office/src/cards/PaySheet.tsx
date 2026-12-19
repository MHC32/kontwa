import { useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session'
import { PIN_INPUT } from '../employees/AccessDialogs'
import { ApiError } from '../lib/api'
import { formatAmount, formatHtg } from '../lib/format'
import { imageUrl } from '../lib/image'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { usePaymentMethods } from '../tickets/tickets'
import { Button, buttonClass } from '../ui/Button'
import { Field, fieldClass, SearchBox } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { Stepper } from '../ui/Stepper'
import { type CardSaleDone, type TillItem, usePayByCard, useTillItems } from './cards'
import { ReadCard } from './TapZone'

type Line = { item: TillItem; quantity: number }

// ponytail: a pocket till, for items sold by the unit at a fixed price and paid with one card. The real till app replaces it.
export function PaySheet({ onClose }: { onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [clientId, setClientId] = useState(() => crypto.randomUUID())
  const [token, setToken] = useState<string | null>(null) // kept while the customer types the PIN
  const [pin, setPin] = useState('')
  const found = useTillItems(search)
  const methods = usePaymentMethods()
  const method = methods.data?.paymentMethods.find((m) => m.kind === 'store_card')
  const pay = usePayByCard()

  const total = lines.reduce((sum, { item, quantity }) => sum + (item.priceCents ?? 0) * quantity, 0)
  const setQuantity = (item: TillItem, typed: string) => {
    const quantity = Math.min(99, Math.max(0, Math.floor(Number(typed) || 0)))
    const known = lines.some((l) => l.item.id === item.id)
    const next = known ? lines.map((l) => (l.item.id === item.id ? { item, quantity } : l)) : [...lines, { item, quantity }]
    setLines(next.filter((l) => l.quantity > 0))
    // Another basket is another sale. The same basket keeps its id: tapping again after a lost answer never charges twice.
    setClientId(crypto.randomUUID())
    setToken(null)
    pay.reset()
  }

  const charge = (cardToken: string, typedPin?: string) => {
    if (!method || pay.isPending) return
    pay.mutate(
      {
        clientId,
        items: lines.map(({ item, quantity }) => ({ productId: item.id, quantity })),
        payments: [{ methodId: method.id, amountCents: total, cardToken, ...(typedPin ? { pin: typedPin } : {}) }],
      },
      {
        onError: (error) => {
          setPin('')
          // The API decides when a PIN is needed. Any refusal but a wrong PIN starts again from the tap.
          const asksPin = error instanceof ApiError && (error.code === 'card_pin_required' || error.code === 'card_pin_invalid')
          setToken(asksPin ? cardToken : null)
        },
      },
    )
  }

  if (pay.data) return <Paid sale={pay.data} lines={lines} onClose={onClose} />

  const choices = found.data?.products.filter((p) => p.priceCents !== null && p.soldBy === 'unit' && !lines.some((l) => l.item.id === p.id)) ?? []
  const error = pay.error instanceof ApiError && pay.error.code === 'card_pin_required' ? null : (pay.error ?? found.error ?? methods.error)
  return (
    <Sheet title="Encaisser avec une carte" onClose={onClose}>
      <div className="flex flex-1 flex-col gap-5 px-7 py-6">
        {methods.data && !method && <Alert>La carte du magasin est éteinte dans les réglages.</Alert>}
        {token === null ? (
          <>
            <SearchBox value={search} onSearch={setSearch} label="Chercher un article" placeholder="Chercher un article" />
            <ul>
              {[...lines, ...choices.map((item) => ({ item, quantity: 0 }))].map(({ item, quantity }) => (
                <li key={item.id} className="flex items-center justify-between gap-4 border-border border-b py-2.5">
                  <span className="min-w-0">
                    {item.name}
                    <span className="block text-muted">{formatHtg(item.priceCents ?? 0)}</span>
                  </span>
                  <Stepper
                    name={item.name}
                    value={quantity ? String(quantity) : ''}
                    max={99}
                    step={1}
                    onChange={(typed) => setQuantity(item, typed)}
                  />
                </li>
              ))}
            </ul>
            {found.isPending && <Loading>Chargement des articles…</Loading>}
            <Total cents={total} />
            {error && <Alert>{error.message}</Alert>}
            {pay.isPending ? (
              <Loading className="py-8 text-center">Paiement en cours…</Loading>
            ) : (
              <ReadCard disabled={total === 0 || !method} onToken={(tapped) => charge(tapped)} />
            )}
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              charge(token, pin)
            }}
            className="flex flex-col gap-5"
          >
            <Total cents={total} />
            {error && <Alert>{error.message}</Alert>}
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
            <div className="flex gap-3 *:flex-1">
              <Button onClick={() => setToken(null)} disabled={pay.isPending}>
                Retour
              </Button>
              <Button type="submit" variant="main" pending={pay.isPending} disabled={pin.length !== 4}>
                Payer {formatHtg(total)}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  )
}

const Total = ({ cents }: { cents: number }) => (
  <p className="flex items-baseline justify-between gap-4 font-bold font-display text-[1.9rem] tabular-nums">
    <span className="text-xl">À payer</span>
    {formatHtg(cents)}
  </p>
)

function Paid({ sale, lines, onClose }: { sale: CardSaleDone; lines: Line[]; onClose: () => void }) {
  const store = useMe().data?.store
  const left = sale.payments.find((p) => p.card)?.card?.balanceCents
  return (
    <Sheet title="Paiement accepté" onClose={onClose} wall>
      <div className="flex flex-col gap-4 px-7 pb-7">
        <ReceiptPrinter>
          <Receipt store={store?.name ?? ''} logo={imageUrl(store?.logoId ?? null)} detail={store?.address ?? ''}>
            <ReceiptRule />
            <dl>
              <ReceiptLine label="Ticket" value={sale.code} kind="small" />
              {lines.map(({ item, quantity }) => (
                <ReceiptLine key={item.id} label={`${quantity} × ${item.name}`} value={formatAmount((item.priceCents ?? 0) * quantity)} />
              ))}
            </dl>
            <ReceiptRule />
            <dl>
              <ReceiptLine label="Total" value={formatAmount(sale.totalCents)} kind="due" />
              {left !== undefined && <ReceiptLine label="Reste sur la carte" value={formatAmount(left)} />}
            </dl>
          </Receipt>
        </ReceiptPrinter>
        <Link to={`/tickets/${sale.id}`} className={buttonClass('line')}>
          Voir le ticket
        </Link>
        <Button variant="main" onClick={onClose}>
          Terminé
        </Button>
      </div>
    </Sheet>
  )
}
