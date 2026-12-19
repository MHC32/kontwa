/** The strokes of the K, in a 32 × 32 box. */
export const K_PATH = 'M11 8v16M11 16l9-8M13.5 14l7 10'

export function Logo() {
  return (
    <span className="flex items-center gap-2.5 font-bold font-display text-2xl">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
        <rect width="32" height="32" rx="7" className="fill-strong" />
        <path
          d={K_PATH}
          className="stroke-accent in-data-[theme=dark]:stroke-on-strong"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
      Kontwa
    </span>
  )
}
