import { Badge } from '../ui/fields'
import { type TicketRow, type TicketType, typeOf } from './tickets'

export function StatusBadge({ type }: { type: TicketType }) {
  if (type === 'cancelled') return <Badge tone="danger">Annulé</Badge>
  if (type === 'refund') return <Badge tone="warning">Remboursé</Badge>
  return null
}

/** How a ticket was paid, unless something more important happened to it. */
export function PaidOrStatus({ ticket }: { ticket: TicketRow }) {
  const type = typeOf(ticket)
  return type === 'sale' ? ticket.methods.join(' + ') : <StatusBadge type={type} />
}
