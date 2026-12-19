import { Nfc } from 'lucide-react'
import { useMe } from '../auth/session'
import { formatAmount } from '../lib/format'
import { imageUrl } from '../lib/image'
import { Badge } from '../ui/fields'
import { StoreLogo } from '../ui/pictures'
import type { StoreCard } from './cards'

/** The card as the customer holds it, at the proportions of a bank card. The shop's name is on it, not Kontwa's. */
export function PlasticCard({ card }: { card: Pick<StoreCard, 'holderName' | 'balanceCents' | 'status'> }) {
  const store = useMe().data?.store
  const blocked = card.status === 'blocked'
  return (
    <span
      className={`flex aspect-[1.586] w-full flex-col justify-between overflow-hidden rounded-[18px] p-5 text-left ${
        blocked ? 'bg-border text-text' : 'bg-strong text-on-strong'
      }`}
    >
      <span className="flex items-center gap-3">
        <StoreLogo name={store?.name ?? ''} src={imageUrl(store?.logoId ?? null)} size="small" />
        <span className="min-w-0 flex-1 truncate font-bold font-display">{store?.name}</span>
        {blocked ? <Badge tone="danger">Bloquée</Badge> : <Nfc className="size-6 shrink-0" aria-hidden="true" />}
      </span>
      <span>
        <span className="block font-display font-extrabold text-[1.9rem] tabular-nums leading-tight">
          {formatAmount(card.balanceCents)} <span className="font-bold text-base">HTG</span>
        </span>
        <span className="block truncate">{card.holderName}</span>
      </span>
    </span>
  )
}
