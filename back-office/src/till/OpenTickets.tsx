import { useState } from 'react'
import { useRight } from '../auth/rights'
import { formatHtg, formatTime, plural } from '../lib/format'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { useTillDiscounts } from '../settings/settings'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Empty, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { type Basket, type OpenTicketRow, readOpenTicket, useDiscard, useOpenTickets, usePutAside } from './till'

/** The baskets put aside in this shop, by any till. */
export function OpenTickets({ busy, onOpen, onClose }: { busy: boolean; onOpen: (basket: Basket) => void; onClose: () => void }) {
  const list = useOpenTickets()
  const discounts = useTillDiscounts().data?.discounts ?? []
  const [opening, setOpening] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [erasing, setErasing] = useState<OpenTicketRow | null>(null)
  const open = async (id: number) => {
    setOpening(id)
    setError('')
    try {
      const { basket, goneItems } = await readOpenTicket(id, discounts)
      if (goneItems.length) toast(`Plus en vente : ${goneItems.join(', ')}`)
      onOpen(basket)
    } catch (e) {
      setError(e instanceof Error ? e.message : '')
      setOpening(null)
      list.refetch()
    }
  }
  return (
    <Sheet title="En attente" onClose={onClose}>
      <div className="flex flex-col gap-4 px-7 py-6">
        {busy && <p className="rounded-[10px] bg-warning-soft px-4 py-3 text-warning">Encaissez ou mettez en attente le panier ouvert d’abord.</p>}
        {(error || list.error) && <Alert>{error || list.error?.message}</Alert>}
        {list.isPending && <Loading>Chargement…</Loading>}
        {list.data?.openTickets.length === 0 && (
          <Empty title="Rien en attente">Depuis un panier, « Mettre en attente » garde les articles pour plus tard.</Empty>
        )}
        <ul className="grid gap-3">
          {list.data?.openTickets.map((t) => (
            <li key={t.id} className="rounded-[14px] border-2 border-border">
              <button
                type="button"
                disabled={busy || opening !== null}
                onClick={() => open(t.id)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-5 pt-4 pb-2 text-left tabular-nums disabled:opacity-60"
              >
                <strong className="text-lg">{t.name}</strong>
                <strong className="font-display text-lg">{formatHtg(t.grossCents)}</strong>
                <span className="text-muted text-sm">
                  {plural(t.lineCount, 'article')}, {formatTime(t.createdAt)}, {t.employeeName}
                </span>
                {t.note && <span className="col-span-2 mt-1">{t.note}</span>}
              </button>
              <button type="button" onClick={() => setErasing(t)} className={`${linkClass} mx-5 mb-3 text-sm`}>
                Supprimer<span className="sr-only"> {t.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {erasing && <Discard ticket={erasing} onClose={() => setErasing(null)} />}
    </Sheet>
  )
}

function Discard({ ticket, onClose }: { ticket: OpenTicketRow; onClose: () => void }) {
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

/** Gives the basket a name so anyone finds it again: a table, a first name, a colour of shirt. */
export function PutAside({ basket, onDone, onClose }: { basket: Basket; onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState(basket.open?.name ?? basket.buyer?.fullName.slice(0, 40) ?? '')
  const once = useSendOnce()
  const put = usePutAside()
  return (
    <Modal
      title="Mettre en attente"
      confirm="Mettre en attente"
      ready={name.trim() !== ''}
      pending={put.isPending}
      error={put.error}
      onClose={onClose}
      onSubmit={() =>
        put.mutate(
          { basket, name: name.trim(), clientId: once.idFor([name, basket]) },
          {
            onSuccess: () => {
              toast('Ticket en attente')
              onDone()
            },
          },
        )
      }
    >
      <div className="mt-5">
        <Field label="Nom du ticket" hint="Pour le retrouver sur toutes les caisses du magasin.">
          <input maxLength={40} placeholder="Table 4, Nadia…" value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

export const OpenTicketsButton = ({ onClick }: { onClick: () => void }) => {
  const count = useOpenTickets().data?.openTickets.length ?? 0
  if (!count) return null
  return (
    <Button onClick={onClick} className="mt-3 w-full justify-between!">
      Tickets en attente
      <span className="min-w-8 rounded-full bg-strong px-2 py-1 text-center text-on-strong text-sm tabular-nums">{count}</span>
    </Button>
  )
}
