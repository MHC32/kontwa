export function Logo() {
  return (
    <span className="flex items-center gap-2.5 font-semibold text-lg text-text">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
        <rect width="32" height="32" rx="8" className="fill-primary" />
        <path d="M11 8v16M11 16l9-8M13.5 14l7 10" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
      Kontwa
    </span>
  )
}
