import { useState } from 'react'
import { useRight } from '../auth/rights'
import { formatHtg, formatTime, plural } from '../lib/format'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { type DiningTable, useOpenRestaurant } from '../settings/restaurant'
import { useTillDiscounts } from '../settings/settings'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Empty, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import type { Seller, TillStore } from './device'
import { FloorPlan } from './FloorPlan'
import { Bill, Discard, Merge, Split } from './TicketActions'
import { type Basket, type OpenTicketRow, readOpenTicket, takenOff, useOpenTickets, usePutAside } from './till'

const ACTIONS = [
  { id: 'bill', label: 'Addition' },
  { id: 'split', label: 'Diviser' },
  { id: 'merge', label: 'Réunir' },
  { id: 'discard', label: 'Supprimer' },
] as const

type OpenTicketsProps = {
  busy: boolean
  store: TillStore
  seller: Seller
  onOpen: (basket: Basket) => void
  onTable: (table: DiningTable) => void
  onClose: () => void
}
type Action = { do: 'bill' | 'split' | 'merge' | 'discard'; ticket: OpenTicketRow } | null

/** The baskets put aside in this shop, by any till. In a restaurant, the room comes first. */
export function OpenTickets({ busy, store, seller, onOpen, onTable, onClose }: OpenTicketsProps) {
  const restaurant = useOpenRestaurant()
  const list = useOpenTickets()
  const discounts = useTillDiscounts().data?.discounts ?? []
  const [opening, setOpening] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [action, setAction] = useState<Action>(null)
  const tickets = list.data?.openTickets ?? []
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
  const done = () => setAction(null)
  return (
    <Sheet title={restaurant ? 'Salle et commandes' : 'En attente'} onClose={onClose}>
      <div className="flex flex-col gap-4 px-7 py-6">
        {busy && <p className="rounded-[10px] bg-warning-soft px-4 py-3 text-warning">Encaissez ou mettez en attente le panier ouvert d’abord.</p>}
        {(error || list.error) && <Alert>{error || list.error?.message}</Alert>}
        {list.isPending && <Loading>Chargement…</Loading>}
        {list.data && !tickets.length && !restaurant?.tables.length && (
          <Empty title="Rien en attente">Depuis un panier, « Mettre en attente » garde les articles pour plus tard.</Empty>
        )}
        {restaurant && restaurant.tables.length > 0 && (
          <FloorPlan
            tables={restaurant.tables}
            tickets={tickets}
            disabled={(_, ticket) => opening !== null || (busy && ticket !== undefined)}
            onTable={(table, ticket) => (ticket ? open(ticket.id) : onTable(table))}
          />
        )}
        {restaurant && tickets.length > 0 && <h3 className="mt-3 font-semibold">Commandes en cours</h3>}
        <ul className="grid gap-3">
          {tickets.map((t) => (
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
              <p className="flex flex-wrap gap-x-5 px-5 pb-2 text-sm">
                {ACTIONS.filter((a) => a.id !== 'merge' || tickets.length > 1).map((a) => (
                  <button key={a.id} type="button" onClick={() => setAction({ do: a.id, ticket: t })} className={`py-1.5 ${linkClass}`}>
                    {a.label}
                    <span className="sr-only"> {t.name}</span>
                  </button>
                ))}
              </p>
            </li>
          ))}
        </ul>
      </div>
      {action?.do === 'bill' && <Bill ticket={action.ticket} store={store} seller={seller} onClose={done} />}
      {action?.do === 'split' && <Split ticket={action.ticket} onClose={done} />}
      {action?.do === 'merge' && <Merge ticket={action.ticket} others={tickets.filter((t) => t.id !== action.ticket.id)} onClose={done} />}
      {action?.do === 'discard' && <Discard ticket={action.ticket} onClose={done} />}
    </Sheet>
  )
}

/** Gives the basket a name so anyone finds it again: a table, a first name, a colour of shirt. */
export function PutAside({ basket, onDone, onClose }: { basket: Basket; onDone: () => void; onClose: () => void }) {
  const restaurant = useOpenRestaurant()
  const tickets = useOpenTickets().data?.openTickets ?? []
  const [table, setTable] = useState(basket.table)
  const stayed = basket.open && basket.open.tableId === (table?.id ?? null)
  const [name, setName] = useState(
    (stayed ? basket.open?.name : basket.table?.name) ?? basket.open?.name ?? basket.buyer?.fullName.slice(0, 40) ?? '',
  )
  const approval = useRight('cancel')
  const asksPin = approval.asksPin && takenOff(basket)
  const seated = restaurant !== null && restaurant.tables.length > 0 && basket.service === 'here'
  const title = restaurant ? 'Envoyer la commande' : 'Mettre en attente'
  const once = useSendOnce()
  const put = usePutAside()
  return (
    <Modal
      title={title}
      confirm={restaurant ? 'Envoyer' : title}
      ready={name.trim() !== '' && (!asksPin || approval.ready)}
      pending={put.isPending}
      error={put.error}
      onClose={onClose}
      onSubmit={() =>
        put.mutate(
          { basket: { ...basket, table }, name: name.trim(), clientId: once.idFor([name, table, basket]), approval: asksPin ? approval.body : {} },
          {
            onSuccess: () => {
              toast(restaurant ? 'Commande envoyée' : 'Ticket en attente')
              onDone()
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-5">
        {seated && (
          <FloorPlan
            tables={restaurant.tables}
            tickets={tickets}
            chosen={table?.id ?? null}
            disabled={(_, ticket) => ticket !== undefined && ticket.id !== basket.open?.id}
            onTable={(next) => {
              // Touched again, the table is let go: the order keeps the name it has.
              setTable(table?.id === next.id ? null : next)
              if (table?.id !== next.id) setName(next.name)
            }}
          />
        )}
        <Field label="Nom du ticket" hint="Pour le retrouver sur toutes les caisses du magasin.">
          <input maxLength={40} placeholder="Table 4, Nadia…" value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        {asksPin && (
          <>
            <p>Un article déjà commandé a été retiré : un responsable doit être d’accord.</p>
            {approval.field}
          </>
        )}
      </div>
    </Modal>
  )
}

export const OpenTicketsButton = ({ onClick }: { onClick: () => void }) => {
  const count = useOpenTickets().data?.openTickets.length ?? 0
  const restaurant = useOpenRestaurant()
  if (!count && !restaurant) return null
  return (
    <Button onClick={onClick} className="mt-3 w-full justify-between!">
      {restaurant ? 'Salle et commandes' : 'Tickets en attente'}
      <span className="min-w-8 rounded-full bg-strong px-2 py-1 text-center text-on-strong text-sm tabular-nums">{count}</span>
    </Button>
  )
}
