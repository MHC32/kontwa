import { Badge } from '../ui/fields'
import type { TicketRow } from './tickets'

export function StatusBadge({ ticket: t }: { ticket: Pick<TicketRow, 'kind' | 'status' | 'totalCents' | 'refundedCents'> }) {
  if (t.status === 'cancelled') return <Badge tone="danger">Annulée</Badge>
  if (t.kind === 'refund') return <Badge tone="warning">Remboursement</Badge>
  if (t.refundedCents === 0) return <Badge tone="success">Vente</Badge>
  return <Badge tone="warning">{t.refundedCents >= t.totalCents ? 'Remboursée' : 'Remboursée en partie'}</Badge>
}
