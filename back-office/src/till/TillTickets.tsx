import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { formatDateTime, formatHtg } from '../lib/format'
import { StatusBadge } from '../tickets/StatusBadge'
import { TicketReceipt } from '../tickets/TicketReceipt'
import { typeOf, useTickets } from '../tickets/tickets'
import { Button } from '../ui/Button'
import { SearchBox } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { type OwnTicket, useOwnTickets } from './till'

/** A customer comes back with a receipt: find the sale, print it again, refund it. */
export function TillTickets({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const everyone = me.data?.rights.includes('tickets') ?? false
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<number | null>(null)
  const own = useOwnTickets(!everyone)
  const all = useTickets(new URLSearchParams({ limit: '50', ...(search && { search }) }).toString(), everyone)
  const list = everyone ? all : own
  if (chosen !== null) {
    return (
      <Sheet title="Ticket" wall onClose={onClose}>
        <div className="px-4 pb-8">
          <Button onClick={() => setChosen(null)} className="mb-4">
            <ArrowLeft className="size-5" aria-hidden="true" />
            Tous les tickets
          </Button>
          <TicketReceipt key={chosen} id={String(chosen)} onOpen={setChosen} />
        </div>
      </Sheet>
    )
  }
  return (
    <Sheet title={everyone ? 'Tickets' : 'Mes tickets'} onClose={onClose}>
      <div className="flex flex-col gap-4 px-7 py-6">
        {everyone && <SearchBox value={search} onSearch={setSearch} label="Rechercher un ticket" placeholder="Code du ticket ou article" />}
        {list.error && <Alert>{list.error.message}</Alert>}
        {list.isPending && <Loading>Chargement…</Loading>}
        {list.data?.tickets.length === 0 && (
          <Empty title="Aucun ticket">{search ? 'Vérifiez le code écrit sur le reçu.' : 'Vos ventes apparaîtront ici.'}</Empty>
        )}
        <ul>
          {list.data?.tickets.map((t) => (
            <li key={t.id}>
              <Row ticket={t} seller={'employeeName' in t ? String(t.employeeName) : null} onOpen={() => setChosen(t.id)} />
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  )
}

function Row({ ticket: t, seller, onOpen }: { ticket: OwnTicket; seller: string | null; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-border border-b py-3 text-left tabular-nums hover:bg-bg"
    >
      <strong className="font-semibold">{t.code}</strong>
      <strong className="text-right">{formatHtg(t.kind === 'refund' ? -t.totalCents : t.totalCents)}</strong>
      <span className="text-muted text-sm">
        {formatDateTime(t.createdAt)}
        {seller && `, ${seller}`}
      </span>
      <span className="text-right">{typeOf(t) !== 'sale' && <StatusBadge type={typeOf(t)} />}</span>
    </button>
  )
}
