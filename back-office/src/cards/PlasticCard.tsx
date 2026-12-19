import { Nfc } from 'lucide-react'
import { useMe } from '../auth/session'
import { K_PATH } from '../layout/Logo'
import { imageUrl } from '../lib/image'
import { Badge } from '../ui/fields'
import { StoreLogo } from '../ui/pictures'
import type { StoreCard } from './cards'
import { designOf } from './designs'

/** "Tap, pay, go", in Creole. */
const SLOGAN = 'Tape, peye, ale.'

type PrintedCard = Pick<StoreCard, 'holderName' | 'cardNumber' | 'design' | 'status'> & { customerNumber: number | null } // null: not created yet

/**
 * The card as the customer holds it, at the size ratio of a bank card. The shop comes first, Kontwa signs at the bottom.
 * No balance on it: plastic cannot change, the screen shows it next to the card.
 * Sizes are in cqw, a share of the card's own width, so it looks the same in the list and in the panel.
 */
export function PlasticCard({ card }: { card: PrintedCard }) {
  const store = useMe().data?.store
  const design = designOf(card.design)
  const blocked = card.status === 'blocked'
  return (
    <span className="@container relative block">
      <span
        style={{ backgroundColor: design.background, color: design.ink }}
        className={`relative block aspect-[1.586] w-full overflow-hidden rounded-[5.5cqw] text-left shadow-[0_16px_28px_-18px_#1a1c38] ${
          blocked ? 'opacity-55 grayscale' : ''
        }`}
      >
        <img src={design.art} alt="" className="absolute inset-0 size-full" />
        <span className="relative flex h-full w-[58%] flex-col justify-between py-[5.8cqw] pl-[5.8cqw]">
          <span className="flex items-center gap-[2.6cqw] *:first:size-[10.5cqw] *:first:rounded-[2.8cqw]">
            <StoreLogo name={store?.name ?? ''} src={imageUrl(store?.logoId ?? null)} size="small" />
            <span className="min-w-0">
              <span className="block truncate font-bold font-display text-[5.3cqw] leading-tight">{store?.name}</span>
              <span className="block text-[3.4cqw] leading-tight">{SLOGAN}</span>
            </span>
          </span>
          <span className="flex items-center gap-[2.5cqw]">
            <Chip color={design.chip} />
            <Nfc className="size-[6cqw]" aria-hidden="true" />
          </span>
          <span className="whitespace-nowrap font-medium font-receipt text-[5.4cqw] leading-none">
            {card.cardNumber.replace(/(.{4})(?=.)/g, '$1 ')}
          </span>
          <span className="text-[3.9cqw] leading-snug">
            <span className="block truncate font-bold">{card.holderName}</span>
            <span className="block">{card.customerNumber === null ? 'Nouveau client' : `Client nº ${card.customerNumber}`}</span>
          </span>
        </span>
        <span
          style={{ backgroundColor: design.background }}
          className="absolute right-0 bottom-0 flex items-center gap-[1.4cqw] rounded-tl-[5cqw] pt-[3cqw] pr-[5.4cqw] pb-[4.6cqw] pl-[3.6cqw] font-bold font-display text-[3.7cqw] leading-none"
        >
          <svg viewBox="7 4 18 24" className="w-[4.4cqw]" aria-hidden="true">
            <path d={K_PATH} stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>
          Kontwa
        </span>
      </span>
      {blocked && (
        <span className="absolute top-[5cqw] right-[5cqw]">
          <Badge tone="danger">Bloquée</Badge>
        </span>
      )}
    </span>
  )
}

/** The metal contacts of the chip. */
function Chip({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 40 30" className="w-[11.5cqw]" aria-hidden="true">
      <rect width="40" height="30" rx="6" fill={color} />
      <path d="M0 10h13M0 20h13M27 10h13M27 20h13M13 0v30M27 0v30M13 15h14" stroke="#2b1f3d" strokeOpacity=".5" strokeWidth="1.4" fill="none" />
    </svg>
  )
}
