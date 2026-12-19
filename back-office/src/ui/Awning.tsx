/** The striped awning over a shop door. The colours follow the palette. */
export function Awning({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 384 46" preserveAspectRatio="none" className={`block w-full ${className}`} aria-hidden="true">
      {[0, 48, 96, 144, 192, 240, 288, 336].map((x) => (
        <path key={x} d={`M${x} 0h48v22a24 24 0 0 1-48 0z`} className={x % 96 ? 'fill-wall' : 'fill-accent'} />
      ))}
    </svg>
  )
}
