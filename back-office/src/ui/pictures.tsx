import { Package } from 'lucide-react'
import { initials } from '../lib/format'

const PHOTO_SIZES = {
  thumb: 'size-11 rounded-[10px] [&>svg]:size-[22px]', // lists
  wide: 'h-28 w-full rounded-md [&>svg]:size-10', // price tags
  big: 'size-26 rounded-[14px] [&>svg]:size-10', // the item's own form
}

type ProductPhotoProps = { src: string | null; size: keyof typeof PHOTO_SIZES; color?: string | null | undefined; className?: string }

/** A product's photo, or a box that keeps its place. The name is always written next to it, so the picture is decorative. */
export function ProductPhoto({ src, size, color, className = 'bg-tint text-on-tint' }: ProductPhotoProps) {
  const shape = `shrink-0 ${PHOTO_SIZES[size]}`
  if (src) return <img src={src} alt="" loading="lazy" className={`bg-bg object-cover ${shape}`} />
  return (
    <span
      aria-hidden="true"
      style={color ? { backgroundColor: color, color: `color-mix(in oklab, ${color}, black 45%)` } : undefined}
      className={`grid place-items-center [&>svg]:opacity-75 ${shape} ${className}`}
    >
      <Package strokeWidth={1.5} />
    </span>
  )
}

const LOGO_SIZES = {
  small: 'size-9 rounded-[9px] text-base',
  normal: 'size-12 rounded-xl text-[1.15rem]',
  big: 'size-21 rounded-[18px] text-3xl',
}

/** The store's mark. It comes before Kontwa's everywhere: this back-office is the owner's. Without a logo, the initials. */
export function StoreLogo({ name, src, size = 'normal' }: { name: string; src: string | null; size?: keyof typeof LOGO_SIZES }) {
  const shape = `shrink-0 ${LOGO_SIZES[size]}`
  if (src) return <img src={src} alt="" className={`bg-white object-contain ${shape}`} />
  return (
    <span aria-hidden="true" className={`grid place-items-center bg-strong font-bold font-display text-on-strong ${shape}`}>
      {initials(name)}
    </span>
  )
}
