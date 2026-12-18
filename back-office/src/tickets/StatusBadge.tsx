import type { TicketRow } from './tickets'

type Shown = Pick<TicketRow, 'kind' | 'status' | 'totalCents' | 'refundedCents'>

function statusOf(t: Shown): [label: string, classes: string] {
  if (t.status === 'cancelled') return ['Annulée', 'bg-danger-soft text-danger']
  if (t.kind === 'refund') return ['Remboursement', 'bg-warning-soft text-warning']
  if (t.refundedCents === 0) return ['Vente', 'bg-success-soft text-success']
  return [t.refundedCents >= t.totalCents ? 'Remboursée' : 'Remboursée en partie', 'bg-warning-soft text-warning']
}

export function StatusBadge({ ticket }: { ticket: Shown }) {
  const [label, classes] = statusOf(ticket)
  return <span className={`inline-block whitespace-nowrap rounded-md px-2.5 py-1 font-medium text-xs ${classes}`}>{label}</span>
}
