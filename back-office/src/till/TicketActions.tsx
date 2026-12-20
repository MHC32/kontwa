import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useRight } from '../auth/rights'
import { formatHtg, formatQuantity, lineTotalCents } from '../lib/format'
import { imageUrl } from '../lib/image'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { GiveReceipt, PaperReceipt } from '../receipt/PaperReceipt'
import { NO_TEXTS, readPaper } from '../receipt/paper'
import { ReceiptPrinter } from '../receipt/Receipt'
import { useReceipt, useTillDiscounts } from '../settings/settings'
import { withOptions } from '../tickets/tickets'
import { Check, Field, Filter, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { Stepper } from '../ui/Stepper'
import type { Seller, TillStore } from './device'
import { paperItems } from './offline'
import { lineKey, linePrice, type OpenTicketRow, readOpenTicket, saleItems, totals, useDiscard, useMerge, useSplit } from './till'

// What can be done with a ticket put aside, without taking it back into the basket.

type ActionProps = { ticket: OpenTicketRow; onClose: () => void }

function useContent(ticket: OpenTicketRow) {
  const discounts = useTillDiscounts().data?.discounts
  return useQuery({
    queryKey: ['till', 'open', ticket.id, ticket.version],
    queryFn: async () => (await readOpenTicket(ticket.id, discounts ?? [])).basket,
    enabled: discounts !== undefined,
    staleTime: 0,
  })
}

/** The bill the customer asks for before paying. It carries no ticket number: nothing is sold yet. */
export function Bill({ ticket, store, seller, onClose }: ActionProps & { store: TillStore; seller: Seller }) {
  const content = useContent(ticket)
  const texts = useReceipt().data ?? NO_TEXTS
  const bill = () => {
    if (!content.data) return null
    const { offs, lines, taxes, total } = totals(content.data)
    const { note, service, buyer } = content.data
    const paper = readPaper(
      {
        code: null,
        createdAt: new Date().toISOString(),
        totalCents: total,
        roundingCents: 0,
        discounts: offs,
        note: note || null,
        service,
        orderName: ticket.name,
        customer: buyer && { id: buyer.id, name: buyer.fullName },
        taxes,
        items: paperItems(lines),
        payments: [],
      },
      { texts, servedBy: seller.fullName },
    )
    return { store: store.name, logo: imageUrl(store.logoId), paper }
  }
  const shown = bill()
  return (
    <Sheet title={`Addition, ${ticket.name}`} wall onClose={onClose}>
      <div className="flex flex-col gap-4 px-5 pb-6">
        {content.error && <Alert>{content.error.message}</Alert>}
        {content.isPending && <Loading>Chargement…</Loading>}
        {shown && (
          <>
            <ReceiptPrinter>
              <PaperReceipt {...shown} />
            </ReceiptPrinter>
            <GiveReceipt {...shown} phone={content.data?.buyer?.phone} />
          </>
        )}
      </div>
    </Sheet>
  )
}

/** Friends who pay apart: what is chosen here leaves for a ticket of its own. */
export function Split({ ticket, onClose }: ActionProps) {
  const content = useContent(ticket)
  const [name, setName] = useState(`${ticket.name.slice(0, 36)} (2)`)
  const [chosen, setChosen] = useState<Record<string, number>>({})
  const split = useSplit(ticket.id)
  const once = useSendOnce()
  const lines = content.data?.lines ?? []
  const moving = lines.flatMap((l) => (chosen[lineKey(l)] ? [{ ...l, quantity: chosen[lineKey(l)]! }] : []))
  const everything = lines.length > 0 && lines.every((l) => chosen[lineKey(l)] === l.quantity)
  const price = moving.reduce((sum, l) => sum + lineTotalCents(linePrice(l), l.quantity), 0)
  return (
    <Modal
      title={`Diviser « ${ticket.name} »`}
      confirm={moving.length ? `Séparer ${formatHtg(price)}` : 'Séparer'}
      ready={moving.length > 0 && !everything && name.trim() !== ''}
      pending={split.isPending}
      error={split.error ?? content.error}
      onClose={onClose}
      onSubmit={() => {
        const body = { version: ticket.version, name: name.trim(), items: saleItems(moving) }
        split.mutate(
          { ...body, clientId: once.idFor(body) },
          {
            onSuccess: () => {
              toast('Ticket divisé')
              onClose()
            },
          },
        )
      }}
    >
      <p className="mt-2 text-muted">Choisissez ce qui part sur le nouveau ticket. Les remises restent sur le premier.</p>
      {content.isPending && <Loading className="mt-5">Chargement…</Loading>}
      <ul className="mt-3">
        {lines.map((l) => {
          const key = lineKey(l)
          const label = withOptions({ name: l.item.name, options: l.options, note: l.note })
          const set = (quantity: number) => setChosen({ ...chosen, [key]: quantity })
          return (
            <li key={key} className="flex items-center justify-between gap-4 border-border border-b py-3">
              {l.item.soldBy === 'weight' ? (
                <Check label={`${label}, ${formatQuantity(l.quantity)} kg`} checked={!!chosen[key]} onChange={(on) => set(on ? l.quantity : 0)} />
              ) : (
                <>
                  <span className="min-w-0">
                    {label}
                    <span className="block text-muted text-sm">sur {formatQuantity(l.quantity)}</span>
                  </span>
                  <Stepper
                    name={label}
                    value={String(chosen[key] ?? 0)}
                    max={l.quantity}
                    step={1}
                    onChange={(typed) => set(Math.min(l.quantity, Math.max(0, Math.floor(Number(typed) || 0))))}
                  />
                </>
              )}
            </li>
          )
        })}
      </ul>
      {everything && <p className="mt-3 font-semibold text-danger">Laissez au moins un article sur le premier ticket.</p>}
      <div className="mt-5">
        <Field label="Nom du nouveau ticket">
          <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

export function Merge({ ticket, others, onClose }: ActionProps & { others: OpenTicketRow[] }) {
  const [chosen, setChosen] = useState('')
  const merge = useMerge(ticket.id)
  const other = others.find((t) => String(t.id) === chosen)
  return (
    <Modal
      title={`Réunir avec « ${ticket.name} »`}
      confirm="Réunir"
      ready={other !== undefined}
      pending={merge.isPending}
      error={merge.error}
      onClose={onClose}
      onSubmit={() =>
        other &&
        merge.mutate(
          { version: ticket.version, other: { id: other.id, version: other.version } },
          {
            onSuccess: () => {
              toast(`« ${other.name} » est sur « ${ticket.name} »`)
              onClose()
            },
          },
        )
      }
    >
      <p className="mt-2 mb-5 text-muted">Les articles de l’autre ticket viennent sur celui-ci, et l’autre disparaît de la liste.</p>
      <Filter label="L’autre ticket" value={chosen} onChange={setChosen}>
        <option value="">Choisir l’autre ticket</option>
        {others.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}, {formatHtg(t.grossCents)}
          </option>
        ))}
      </Filter>
    </Modal>
  )
}

export function Discard({ ticket, onClose }: ActionProps) {
  const discard = useDiscard(ticket.id)
  const approval = useRight('cancel')
  return (
    <Modal
      title={`Supprimer « ${ticket.name} » ?`}
      confirm="Supprimer"
      danger
      ready={approval.ready}
      pending={discard.isPending}
      error={discard.error}
      onClose={onClose}
      onSubmit={() =>
        discard.mutate(approval.body, {
          onSuccess: () => {
            toast('Ticket supprimé')
            onClose()
          },
        })
      }
    >
      <p className="mt-2 mb-5 text-muted">Ses articles ne seront pas vendus. Le stock ne bouge pas.</p>
      {approval.field}
    </Modal>
  )
}
