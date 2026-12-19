import { Badge } from '../ui/fields'
import { type TicketRow, typeOf } from './tickets'

/** How a ticket was paid, unless something more important happened to it. */
export function PaidOrStatus({ ticket }: { ticket: TicketRow }) {
  const type = typeOf(ticket)
  if (type === 'cancelled') return <Badge tone="danger">Annulé</Badge>
  if (type === 'refund') return <Badge tone="warning">Remboursé</Badge>
  return ticket.methods.join(' + ')
}
