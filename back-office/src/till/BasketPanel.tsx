import { MessageSquareText, Smartphone, Trash2, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { useRight } from '../auth/rights'
import { formatAmount, formatHtg, formatQuantity, lineTotalCents, plural } from '../lib/format'
import { formatRate } from '../receipt/paper'
import { discountValue } from '../settings/Discounts'
import { SERVICES, useOpenRestaurant } from '../settings/restaurant'
import { useTillDiscounts } from '../settings/settings'
import { withOptions } from '../tickets/tickets'
import { Button, linkClass } from '../ui/Button'
import { Field, Filter, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Segmented } from '../ui/Segmented'
import { Stepper } from '../ui/Stepper'
import { BuyerSheet } from './BuyerSheet'
import { PhoneSheet } from './Present'
import { type Basket, EMPTY, type Line, lineKey, linePrice, totals, withNote } from './till'

type PanelProps = { basket: Basket; blocked: boolean; onChange: (basket: Basket) => void; onPay: () => void; onAside: () => void }

export function BasketPanel({ basket, blocked, onChange, onPay, onAside }: PanelProps) {
  const [choosing, setChoosing] = useState(false)
  const [linking, setLinking] = useState(false)
  const discounts = useTillDiscounts().data?.discounts ?? []
  const { asksPin } = useRight('discount')
  const [noting, setNoting] = useState(false)
  const { lines, buyer, table } = basket
  const restaurant = useOpenRestaurant()
  const [speaking, setSpeaking] = useState<Line | null>(null) // the line whose note is being written
  const { gross, off, offs, added, total } = totals(basket)
  const setQuantity = (key: string, quantity: number) =>
    onChange({ ...basket, lines: lines.map((l) => (lineKey(l) === key ? { ...l, quantity } : l)).filter((l) => l.quantity > 0) })
  const free = discounts.filter((d) => !basket.discounts.some((chosen) => chosen.id === d.id))
  const tooMuch = off > 0 && off >= gross

  if (!lines.length) {
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-muted">
        <p>
          <strong className="block font-display text-text text-xl">{table ? table.name : 'Panier vide'}</strong>
          Touchez un article pour commencer.
        </p>
      </div>
    )
  }
  return (
    <>
      <ul className="flex-1 overflow-y-auto px-5">
        {lines.map((line) => {
          const { item, quantity, options } = line
          const key = lineKey(line)
          const name = withOptions({ name: item.name, options, note: line.note })
          return (
            <li key={key} className="flex items-center gap-3 border-border border-b py-3">
              <span className="min-w-0 flex-1">
                <strong className="block font-semibold leading-tight">{item.name}</strong>
                {options.length > 0 && <span className="block text-sm">{options.map((o) => o.name).join(', ')}</span>}
                <span className="text-muted text-sm tabular-nums">
                  {item.soldBy === 'weight' && `${formatQuantity(quantity)} kg, `}
                  {formatHtg(lineTotalCents(linePrice(line), quantity))}
                </span>
                {restaurant && (
                  <button type="button" onClick={() => setSpeaking(line)} className={`block text-left text-sm ${linkClass}`}>
                    {line.note || 'Précision'}
                    <span className="sr-only"> pour {item.name}</span>
                  </button>
                )}
              </span>
              {item.soldBy === 'unit' ? (
                <Stepper
                  name={name}
                  value={String(quantity)}
                  max={10_000}
                  step={1}
                  onChange={(typed) => setQuantity(key, Math.min(10_000, Math.max(0, Math.floor(Number(typed) || 0))))}
                />
              ) : (
                <button
                  type="button"
                  aria-label={`Retirer ${name}`}
                  onClick={() => setQuantity(key, 0)}
                  className="grid size-11 place-items-center rounded-[10px] text-muted hover:bg-bg hover:text-danger"
                >
                  <Trash2 className="size-5" aria-hidden="true" />
                </button>
              )}
            </li>
          )
        })}
        <li className="py-3 text-right">
          <button type="button" onClick={() => onChange(EMPTY)} className={`${linkClass} text-sm`}>
            Vider le panier
          </button>
        </li>
      </ul>
      <div className="sticky bottom-0 grid gap-3 border-border border-t bg-surface px-5 pt-4 pb-5">
        {restaurant && (
          <Segmented legend="Service" options={SERVICES} value={basket.service ?? 'here'} onChange={(service) => onChange({ ...basket, service })} />
        )}
        {buyer ? (
          <p className="flex items-center gap-2">
            <UserRound className="size-5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <strong className="block truncate">{buyer.fullName}</strong>
              {buyer.points > 0 && <span className="text-muted text-sm">{plural(buyer.points, 'point')}</span>}
            </span>
            <button
              type="button"
              aria-label="Lier son téléphone"
              title="Lier son téléphone"
              onClick={() => setLinking(true)}
              className="grid size-9 place-items-center rounded-[10px] text-muted hover:bg-bg"
            >
              <Smartphone className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Retirer le client"
              onClick={() => onChange({ ...basket, buyer: null })}
              className="grid size-9 place-items-center rounded-[10px] text-muted hover:bg-bg"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </p>
        ) : (
          <button type="button" onClick={() => setChoosing(true)} className={`flex items-center gap-2 justify-self-start ${linkClass}`}>
            <UserRound className="size-5" aria-hidden="true" />
            Ajouter le client
          </button>
        )}
        {free.length > 0 && basket.discounts.length < 5 && (
          <Filter
            label="Remise"
            value=""
            onChange={(id) => onChange({ ...basket, discounts: [...basket.discounts, ...discounts.filter((d) => String(d.id) === id)] })}
          >
            <option value="">{basket.discounts.length ? 'Ajouter une autre remise' : 'Sans remise'}</option>
            {free.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}, {discountValue(d)}
                {d.restricted && asksPin && ' (avec un responsable)'}
              </option>
            ))}
          </Filter>
        )}
        {noting || basket.note ? (
          <input
            aria-label="Commentaire"
            placeholder="Commentaire, sur le reçu aussi"
            maxLength={200}
            // biome-ignore lint/a11y/noAutofocus: the seller has just asked for it
            autoFocus={noting}
            value={basket.note}
            onChange={(e) => onChange({ ...basket, note: e.target.value })}
            className={fieldClass}
          />
        ) : (
          <button type="button" onClick={() => setNoting(true)} className={`flex items-center gap-2 justify-self-start ${linkClass}`}>
            <MessageSquareText className="size-5" aria-hidden="true" />
            Ajouter un commentaire
          </button>
        )}
        {tooMuch && <p className="font-semibold text-danger">Cette remise dépasse le total.</p>}
        <dl className="tabular-nums">
          {offs.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-2 text-muted">
              <dt className="flex min-w-0 items-center gap-1">
                {d.name}
                <button
                  type="button"
                  aria-label={`Retirer la remise ${d.name}`}
                  onClick={() => onChange({ ...basket, discounts: basket.discounts.filter((chosen) => chosen.id !== d.id) })}
                  className="grid size-9 place-items-center rounded-[10px] hover:bg-bg"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </dt>
              <dd>{formatAmount(-d.cents)}</dd>
            </div>
          ))}
          {added.map((tax) => (
            <div key={tax.id} className="flex justify-between gap-4 text-muted">
              <dt>
                {tax.name} {formatRate(tax.rate)}
              </dt>
              <dd>{formatAmount(tax.cents)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between font-bold font-display text-[1.9rem]">
            <dt className="text-xl">Total</dt>
            <dd>{formatHtg(Math.max(0, total))}</dd>
          </div>
        </dl>
        <Button variant="main" disabled={blocked || tooMuch} onClick={onPay} className="py-4! text-lg">
          {blocked ? 'Ouvrez d’abord votre caisse' : 'Encaisser'}
        </Button>
        <Button onClick={onAside}>
          {restaurant
            ? table
              ? `Envoyer, ${table.name}`
              : 'Envoyer la commande'
            : basket.open
              ? `Remettre « ${basket.open.name} » en attente`
              : 'Mettre en attente'}
        </Button>
      </div>
      {speaking && (
        <NoteDialog
          line={speaking}
          onClose={() => setSpeaking(null)}
          onNote={(note) => {
            onChange({ ...basket, lines: withNote(lines, speaking, note) })
            setSpeaking(null)
          }}
        />
      )}
      {linking && buyer && <PhoneSheet buyer={buyer} onClose={() => setLinking(false)} />}
      {choosing && (
        <BuyerSheet
          onClose={() => setChoosing(false)}
          onChosen={(next) => {
            onChange({ ...basket, buyer: next })
            setChoosing(false)
          }}
        />
      )}
    </>
  )
}

/** What the kitchen has to know about this dish alone. */
function NoteDialog({ line, onNote, onClose }: { line: Line; onNote: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState(line.note ?? '')
  return (
    <Modal title={line.item.name} confirm="Enregistrer" ready pending={false} error={null} onClose={onClose} onSubmit={() => onNote(note.trim())}>
      <div className="mt-5">
        <Field label="Précision pour la cuisine" hint="Écrite aussi sur le reçu.">
          <input
            maxLength={100}
            placeholder="Sans piment, bien cuit…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={fieldClass}
          />
        </Field>
      </div>
    </Modal>
  )
}
