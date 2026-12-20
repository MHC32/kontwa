import { bars } from '../lib/code128'

const QUIET = 10 // the white margin a scanner needs on each side, in modules

/** Black on white whatever the theme: a scanner reads the contrast. Nothing for a text a barcode cannot write. */
export function Barcode({ text, className }: { text: string; className?: string }) {
  const code = bars(text)
  if (!code) return null
  return (
    <svg
      role="img"
      aria-label={`Code-barres ${text}`}
      viewBox={`0 0 ${code.width + 2 * QUIET} 40`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width="100%" height="100%" fill="#fff" />
      <path d={code.bars.map(([x, w]) => `M${x + QUIET} 0h${w}v40h-${w}z`).join('')} fill="#000" />
    </svg>
  )
}
