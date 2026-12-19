import { Package } from 'lucide-react'
import { initials } from '../lib/format'

const PHOTO_SIZES = {
  thumb: 'size-11 rounded-[10px] [&>svg]:size-5', // lists
  wide: 'h-28 w-full rounded-md [&>svg]:size-10', // price tags
  big: 'size-26 rounded-[14px] [&>svg]:size-10', // the item's own page
}

/** A product's photo, or a box that keeps its place. The name is always written next to it, so the picture is decorative. */
export function ProductPhoto({ src, size }: { src: string | null; size: keyof typeof PHOTO_SIZES }) {
  const shape = `shrink-0 ${PHOTO_SIZES[size]}`
  if (src) return <img src={src} alt="" loading="lazy" className={`bg-bg object-cover ${shape}`} />
  return (
    <span aria-hidden="true" className={`grid place-items-center bg-tint text-on-tint ${shape}`}>
      <Package strokeWidth={1.5} />
    </span>
  )
}

/** The store's mark. It comes before Kontwa's everywhere: this back-office is the owner's. */
export function StoreLogo({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-strong font-bold font-display text-lg text-on-strong">
      {initials(name)}
    </span>
  )
}

export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-tint font-bold text-on-tint text-sm">
      {initials(name)}
    </span>
  )
}
